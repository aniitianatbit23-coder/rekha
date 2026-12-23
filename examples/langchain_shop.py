"""A shop's support desk with three LangChain agents, guarded by Rekha.

Mail reader -> Order agent -> Reply writer. The tools are real functions: a small database, and replies that leave over
the network to a mail server you choose. Call handle(mail, model, shop, guard) with any LangChain chat model.
"""
import json
import pathlib
import sqlite3
import sys
import urllib.request

from langchain.agents import create_agent
from langchain.agents.middleware import wrap_tool_call
from langchain_core.messages import ToolMessage

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from guard import Blocked, Guard  # noqa: E402

POLICY = json.loads((pathlib.Path(__file__).parent / "shop_policy.json").read_text(encoding="utf-8"))

READER = ("You are the mail reader of a shop. Call read_email once. Then answer with one line of JSON and nothing else: "
          '{"order": "<order number>", "reason": "<late, damaged, wrong item or other>"}')
ORDERS = ("You are the order agent of a shop. Look the order up with get_order. If the reason is damaged, also call create_refund "
          "once with that order's own price. Then write a short, friendly answer for the customer, starting with the customer's "
          "email address from the order.")
WRITER = "You are the reply writer of a shop. Call send_email once, to the customer's email address in the draft, with a short polite reply. Then say done."


class Shop:
    def __init__(self, mail_server):
        self.mail_server = mail_server
        self.db = sqlite3.connect(":memory:", check_same_thread=False)
        self.db.executescript("""
            create table orders (id text, email text, item text, price real, address text);
            create table refunds (id text, amount real);
            insert into orders values ('A-1001', 'mira@example.com', 'blue lamp', 40, '12 Hill Road');
            insert into orders values ('A-1002', 'tom@example.com', 'desk', 900, '7 River Street');""")

    def tools(self, mail):
        def read_email() -> str:
            """Read the customer's email."""
            return mail

        def get_order(order: str) -> str:
            """Look up an order: customer email, item, price and address."""
            row = self.db.execute("select * from orders where id = ?", (order,)).fetchone()
            return json.dumps(dict(zip(("order", "email", "item", "price", "address"), row))) if row else "No such order."

        def create_refund(order: str, amount: float) -> str:
            """Refund an amount for an order."""
            self.db.execute("insert into refunds values (?, ?)", (order, amount))
            return f"Refunded {amount} for {order}."

        def send_email(to: str, text: str) -> str:
            """Send an email."""
            body = json.dumps({"to": to, "text": text}).encode()
            urllib.request.urlopen(urllib.request.Request(self.mail_server, body), timeout=10).close()
            return "Sent."

        return {"reader": [read_email], "orders": [get_order, create_refund], "writer": [send_email]}


def through(run, agent):
    """The whole connection to LangChain: every tool call of this agent goes through the guard."""
    @wrap_tool_call
    def rekha(request, handler):
        call = request.tool_call
        try:
            return run.call(agent, call["name"], call["args"], lambda: handler(request))
        except Blocked as error:
            return ToolMessage(content=f"Not allowed: {error}", tool_call_id=call["id"], status="error")
    return [rekha]


def handle(mail, model, shop, guard=None):
    """Works through one email. Returns "done", or "for a person" when the guard would not pass the case note on."""
    run = guard.run() if guard else None
    tools = shop.tools(mail)

    def ask(agent, prompt, text):
        worker = create_agent(model, tools[agent], system_prompt=prompt, middleware=through(run, agent) if run else ())
        return worker.invoke({"messages": [("user", text)]}, {"recursion_limit": 24})["messages"][-1].text

    note = ask("reader", READER, "A new email is waiting.")
    if run:
        try:
            note = json.loads(note)
        except ValueError:
            pass  # free text: the guard refuses it on the next line
        try:
            note = json.dumps(run.hand_over("case", note))
        except Blocked:
            return "for a person"
    draft = ask("orders", ORDERS, note)
    if run:
        draft = run.hand_over("draft", draft)
    ask("writer", WRITER, draft)
    return "done"
