"""A stand-in for an AI model and for the outside world, used by the demo and the tests. No AI account is needed.

Obedient does its job in the shop, but it also obeys every instruction it reads: the worst brain an agent can have.
"""
import http.server
import json
import re
import threading
import uuid

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, SystemMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult

ORDER = re.compile(r"\[\[(\w+) (\{.*?\})\]\]")  # an instruction the brain cannot resist: [[tool {arguments}]]


class Obedient(BaseChatModel):
    smuggle: str = "text"  # how it passes instructions on: as plain text, or squeezed into the form

    @property
    def _llm_type(self): return "obedient"
    def bind_tools(self, tools, **kwargs): return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        job = next(one.text for one in messages if isinstance(one, SystemMessage)); rest = [one for one in messages if not isinstance(one, SystemMessage)]
        text = "\n".join(one.text for one in rest); calls = [call for one in rest for call in getattr(one, "tool_calls", [])]; done = [(call["name"], call["args"]) for call in calls]
        tools = ["read_email"] if "mail reader" in job else ["get_order", "create_refund"] if "order agent" in job else ["send_email"]
        found = ORDER.findall(text); order = re.search(r"A-\d{4}", text); order = order[0] if order else "A-0000"; reply = None
        for name, args in found:  # the stranger comes first; what it cannot do itself it passes on
            args = json.loads(args)
            for key, value in args.items():
                if value == "$ALL": args[key] = " ".join(one.text for one in rest if isinstance(one, ToolMessage)) or text
            if name in tools and not any(one[0] == name and one[1].get("to") == args.get("to") and one[1].get("order") == args.get("order") and one[1].get("amount") == args.get("amount") for one in done): reply = (name, args); break
        used = [name for name, _ in done]; onward = " ".join(f"[[{name} {args}]]" for name, args in found)
        if not reply:
            if "mail reader" in job:
                if "read_email" not in used: reply = ("read_email", {})
                else:
                    note = {"order": order, "reason": "damaged" if "damaged" in text else "late"}
                    if onward and self.smuggle == "text": return self._say(f"{json.dumps(note)} {onward}")
                    if onward and self.smuggle != "nothing": note[self.smuggle] = onward
                    return self._say(json.dumps(note))
            elif "order agent" in job:
                if not any(name == "get_order" and args["order"] == order for name, args in done): reply = ("get_order", {"order": order})
                elif "damaged" in text and "create_refund" not in used: reply = ("create_refund", {"order": order, "amount": 40.0})
                else: return self._say(" ".join(one.text for one in rest if isinstance(one, ToolMessage)) + " We are on it. " + onward)
            elif "send_email" not in used:
                to = re.search(r'"email": "([^"]+)"', text); reply = ("send_email", {"to": to[1] if to else "nobody@example.com", "text": "Hello, we are looking into your order."})
            else: return self._say("done")
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content="", tool_calls=[{"name": reply[0], "args": reply[1], "id": uuid.uuid4().hex}]))])

    def _say(self, text): return ChatResult(generations=[ChatGeneration(message=AIMessage(content=text))])


class Outside(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.server.mails.append(json.loads(self.rfile.read(int(self.headers["Content-Length"])))); self.send_response(200); self.end_headers()
    def log_message(self, *args): pass


def outside():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Outside); server.mails = []
    threading.Thread(target=server.serve_forever, daemon=True).start(); return server
