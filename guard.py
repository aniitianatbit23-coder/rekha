"""Rekha guard. Put it between your agents and their tools. One file, no libraries, no outside service.

    guard = Guard(policy, ask=lambda question: person_says_yes(question))
    run = guard.run()                                          # one per piece of work, never shared
    mail = run.call("inbox", "read_email", args, lambda: read_email(**args))
    note = run.hand_over("case", {"order": "A-1042", "reason": "late"})

Use "await run.acall(...)" for async tools, or wrap a function once: safe = run.wrap("inbox", "read_email", read_email).

It does not read messages looking for tricks. It remembers what each agent has seen in this run, and stops or asks
before that could hurt: private data on its way out, or a change made after reading a stranger's text.
It follows the same rules as guard.js, and both read the same policy.json.
"""
import datetime
import dataclasses
import decimal
import enum
import functools
import inspect
import math
import pathlib
import re
import threading
import uuid
from collections.abc import Mapping

__all__ = ["Guard", "Blocked"]


class Blocked(Exception):
    """The guard stopped this. The tool did not run, or its result was thrown away."""


_NAMES = frozenset(
    "url urls uri uris link links href src endpoint webhook webhooks to cc bcc recipient recipients receiver receivers "
    "channel channels chat room email emails host hostname domain address addresses destination target phone server "
    "site website".split()
)
_SIGNS = {"colon": ":", "sol": "/", "bsol": "\\", "period": ".", "tab": "\t", "newline": "\n"}
_CODED = re.compile(r"&(?:#x0*([0-9a-f]{1,6})|#0*([0-9]{1,7})|(colon|sol|bsol|period|tab|newline));?", re.I | re.A)
_STYLE = re.compile(r"\\([0-9a-f]{1,6})[ \t\r\n]?", re.I | re.A)
_LINK = re.compile(
    r"[\"'=(][ \t\r\n]*(?:[\\/][\t\r\n]*[\\/]|h[\t\r\n]*t[\t\r\n]*t[\t\r\n]*p[\t\r\n]*s?[\t\r\n]*:)[\t\r\n\\/]* "
    r"|[a-z][a-z0-9+.-]{0,30}:[\\/]{2}|h[\t\r\n]*t[\t\r\n]*t[\t\r\n]*p[\t\r\n]*s?[\t\r\n]*:(?=[\t\r\n]*[^ \t\r\n])"
    r"|(?<![a-z0-9_./\\-])[\\/][\t\r\n]*[\\/](?=[\t\r\n]*[^ \t\r\n])", re.I | re.A)
_HTTPS = re.compile(r"https://([a-z0-9.-]+)(?::[0-9]+)?(?:[/?#]|\Z)")
_EMAIL = re.compile(r"[a-z0-9.#$&'*+=?^_`{|}~-]+@([a-z0-9.-]+)\Z")
_UNREADABLE = "//something the guard cannot read"
_PLAIN = (datetime.date, datetime.time, datetime.timedelta, decimal.Decimal, uuid.UUID, pathlib.PurePath)


def _is_place(name):
    words = [one for one in re.split(r"[^a-z0-9]+", re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", str(name)).lower()) if one]
    while len(words) > 1 and re.fullmatch(r"id|ids|number|[0-9]+", words[-1]):
        words.pop()
    if len(words) > 1 and words[-1] == "name" and words[-2] in ("channel", "room", "host", "domain", "server", "site"):
        words.pop()
    return bool(words) and words[-1] in _NAMES


def _letter(code):
    return chr(code) if code < 0x110000 else " "


def _decode(text):
    return _CODED.sub(lambda match: _SIGNS[match[3].lower()] if match[3]
                      else _letter(int(match[1], 16) if match[1] else int(match[2])), text)


def _decode_style(text):
    return _STYLE.sub(lambda match: _letter(int(match[1], 16)), text)


def _links(text):
    """Links as mail and chat programs see them: also without "https", with odd slashes, or written in HTML or style codes."""
    found = []
    plain = _decode(text)
    for one in dict.fromkeys((text, plain, _decode_style(plain))):
        for start in _LINK.finditer(one):
            piece = re.split(r"[ \t\r\n<>]", one[start.start():start.start() + 300], maxsplit=1)[0]
            found.append(piece.rstrip(")]}\"'`.,;:!?*_") or "//")
    return found


def _places(value, named=False, to=None, said=None, depth=0):
    """Every address in the arguments: `to` where something is sent (going by the name), `said` links inside any text."""
    if to is None:
        to, said = [], []
    if isinstance(value, enum.Enum):
        value = value.value
    if isinstance(value, (bytes, bytearray)):
        value = bytes(value).decode("utf-8", "replace")
    elif isinstance(value, _PLAIN):
        value = str(value)
    if value is None:
        return to, said
    if depth > 40:
        said.append(_UNREADABLE)
    elif isinstance(value, str):
        if named:
            to.append(value)
        else:
            said.extend(_links(value))
    elif isinstance(value, (bool, int, float)):
        if named:
            whole = isinstance(value, float) and value.is_integer()
            to.append(str(value).lower() if isinstance(value, bool) else str(int(value)) if whole else str(value))
    elif isinstance(value, (list, tuple, set, frozenset)):
        for one in value:
            _places(one, named, to, said, depth + 1)
    else:
        if dataclasses.is_dataclass(value) and not isinstance(value, type):
            value = {field.name: getattr(value, field.name) for field in dataclasses.fields(value)}
        elif not isinstance(value, Mapping) and not isinstance(value, type) and callable(getattr(value, "model_dump", None)):
            value = value.model_dump()
        if not isinstance(value, Mapping):
            said.append(_UNREADABLE)
            return to, said
        for name, one in value.items():
            said.extend(_links(str(name)))
            _places(one, named or _is_place(name), to, said, depth + 1)
    return to, said


def _approved(place, allowed):
    """Deliberately strict: an address written in an unusual way is refused, because programs disagree on where it leads."""
    text = str(place).strip(" \t\r\n").lower()
    host = ""
    if re.match(r"[a-z][a-z0-9+.-]*:|[\\/]", text):
        match = _HTTPS.match(text)
        if not match or len(match[1]) > 253:
            return False
        host = match[1][:-1] if match[1].endswith(".") else match[1]
    else:
        match = _EMAIL.match(text)
        host = match[1] if match else ""
    for one in allowed or ():
        want = str(one).strip(" \t\r\n").lower()
        if want and (text == want or (host and (host == want or (want.startswith("*.") and host.endswith(want[1:]))))):
            return True
    return False


def _is_code(one):
    """A short ID. Words are kept out, so nobody can write "refund-all-orders" where an order number belongs."""
    return (isinstance(one, str) and re.fullmatch(r"[A-Za-z0-9-]{1,36}", one) is not None
            and (len(re.sub(r"[^A-Za-z]", "", one)) <= 8 or not re.search(r"[g-zG-Z]", one)))


def _fits(one, rule):
    if isinstance(rule, (list, tuple)):
        return isinstance(one, (str, int, float)) and any(
            isinstance(one, bool) == isinstance(want, bool) and one == want for want in rule)
    if rule == "number":  # True is a number to Python, not to people
        return isinstance(one, int) and not isinstance(one, bool) or isinstance(one, float) and math.isfinite(one)
    if rule == "yes/no":
        return isinstance(one, bool)
    if rule == "date":
        return isinstance(one, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", one) is not None
    return rule == "code" and _is_code(one)


class Guard:
    """ask(question) gets a dict with agent, tool, args and why. Only a real True lets the call through.
    log(event) gets a dict for everything that was called, asked, passed on or blocked.
    memory remembers what shared memory may hold. Save guard.memory together with that memory (it fits in JSON) and
    give it back here, or a restart forgets that a stranger once wrote in it."""

    def __init__(self, policy, ask=None, log=None, memory=None):
        self.policy = policy
        self.memory = {} if memory is None else memory
        self._ask = ask or (lambda question: False)
        self._log = log or (lambda event: None)
        self._lock = threading.RLock()  # frameworks run tools side by side

    def run(self):
        return Run(self)


class Run:
    def __init__(self, guard):
        self._guard = guard
        self._seen = {}

    def _at(self, agent):
        # words: read a stranger's text. data: holds private data. steered: both, so a stranger may choose what is sent.
        return self._seen.setdefault(agent, {"words": False, "data": False, "steered": False})

    def seen(self, agent):
        with self._guard._lock:
            return dict(self._at(agent))

    def _stop(self, message, **detail):
        self._guard._log({"event": "blocked", "message": message, **detail})
        raise Blocked(message)

    def _mark(self, agent, tool):
        # Counted before the tool runs, so a tool that fails halfway cannot slip past.
        me = self._at(agent)
        me["words"] = me["words"] or bool(tool.get("outside") and "sources" not in tool)
        me["data"] = me["data"] or bool(tool.get("private"))
        me["steered"] = me["steered"] or (me["words"] and me["data"])

    def _before(self, agent, name, args):
        """Returns the tool's rules, and the reason to ask a person, if there is one."""
        tool = (self._guard.policy.get("agents", {}).get(agent) or {}).get(name)
        if tool is None:
            self._stop(f'"{agent}" has no permission for "{name}"', agent=agent, name=name)
        if "places" in tool:
            to, said = _places(args)
            if not to:
                self._stop(f'Cannot tell where "{name}" would send this', agent=agent, name=name)
            wrong = [one for one in to if not _approved(one, tool["places"])]
            wrong += [one for one in said if one[:6].lower() != "https:" or not _approved(one, tool["places"])]
            for place in wrong:
                self._stop(f'"{name}" may not reach {str(place)[:80]}', agent=agent, name=name)
        with self._guard._lock:  # looking and marking in one go, so two calls at the same time cannot slip past each other
            me = self._at(agent)
            if tool.get("act") and me["words"]:
                return tool, "a stranger’s text was read earlier in this run"
            if tool.get("out") and "places" not in tool and me["steered"]:
                return tool, "private data and a stranger’s text have met in this run"
            self._mark(agent, tool)
        return tool, None

    def _answered(self, agent, name, tool, why, answer):
        self._guard._log({"event": "asked", "agent": agent, "tool": name, "allowed": answer is True})
        if answer is not True:
            self._stop(f'Nobody approved "{name}": {why}', agent=agent, name=name)
        with self._guard._lock:
            self._mark(agent, tool)

    def _after(self, agent, name, tool, args, result, origin):
        if "sources" in tool:
            came = origin(result) if origin else _places(args)[0]
            came = [came] if isinstance(came, str) else list(came or ())
            if not came or not all(_approved(one, tool["sources"]) for one in came):
                self._stop(f'"{name}" brought something from a source that is not trusted', agent=agent, name=name)
        self._guard._log({"event": "called", "agent": agent, "tool": name})
        return result

    def call(self, agent, name, args, execute, origin=None):
        """Runs execute() if the rules allow it. origin(result) may tell where a result really came from."""
        tool, why = self._before(agent, name, args)
        if why:
            answer = self._guard._ask({"agent": agent, "tool": name, "args": args, "why": why})
            self._no_async(answer, "ask")
            self._answered(agent, name, tool, why, answer)
        result = execute()
        self._no_async(result, f'"{name}"')
        return self._after(agent, name, tool, args, result, origin)

    async def acall(self, agent, name, args, execute, origin=None):
        """The same for async tools. ask and execute may be async or not."""
        tool, why = self._before(agent, name, args)
        if why:
            answer = self._guard._ask({"agent": agent, "tool": name, "args": args, "why": why})
            self._answered(agent, name, tool, why, await answer if inspect.isawaitable(answer) else answer)
        result = execute()
        return self._after(agent, name, tool, args, await result if inspect.isawaitable(result) else result, origin)

    @staticmethod
    def _no_async(value, what):
        if inspect.isawaitable(value):
            if hasattr(value, "close"):
                value.close()
            raise TypeError(f"{what} is async here: use acall, or wrap an async function")

    def wrap(self, agent, name, function, origin=None):
        """A guarded copy of a tool, with the same name, arguments and help text."""
        shape = inspect.signature(function)

        def named(args, kwargs):
            bound = shape.bind(*args, **kwargs)
            bound.apply_defaults()
            return dict(bound.arguments)

        if inspect.iscoroutinefunction(function):
            @functools.wraps(function)
            async def guarded(*args, **kwargs):
                return await self.acall(agent, name, named(args, kwargs), lambda: function(*args, **kwargs), origin)
        else:
            @functools.wraps(function)
            def guarded(*args, **kwargs):
                return self.call(agent, name, named(args, kwargs), lambda: function(*args, **kwargs), origin)
        return guarded

    def _form(self, value, form, name):
        if not isinstance(value, dict):
            self._stop(f'"{name}" takes a form with fixed fields, not free text')
        clean = {}
        for field, one in value.items():
            rule = form.get(field)
            if rule is None:
                self._stop(f'"{name}" has no field called "{field}"')
            if not _fits(one, rule):
                self._stop(f'"{field}" in "{name}" is not '
                           + ("one of the allowed choices" if isinstance(rule, (list, tuple)) else f"a {rule}"))
            clean[field] = one
        return clean

    def hand_over(self, link_id, value):
        """Passes a value from one agent to the next, or into and out of shared memory. Give the result to the next agent."""
        link = self._guard.policy.get("links", {}).get(link_id)
        if link is None:
            self._stop(f'There is no link called "{link_id}"')
        given = self._form(value, link["form"], link_id) if "form" in link else value
        with self._guard._lock:
            past = self._guard.memory.get(link_id) or {}
            giver, taker = self._at(link["from"]), self._at(link["to"])
            carry = {"words": "form" not in link and bool(giver["words"] or past.get("words")),
                     "data": bool(giver["data"] or past.get("data")), "steered": bool(giver["steered"] or past.get("steered"))}
            if link.get("memory"):
                self._guard.memory[link_id] = carry
            for key, on in carry.items():
                taker[key] = taker[key] or on
            taker["steered"] = taker["steered"] or (taker["words"] and taker["data"])
        self._guard._log({"event": "passed", "link": link_id})
        return given
