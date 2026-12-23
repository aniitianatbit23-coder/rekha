# Rekha

Shows how a stranger could turn your AI agents against you, and works out the smallest set of limits that stops it while the work you need keeps running. It needs no AI account, no key and no server.

## Files

- `index.html`, `style.css`, `app.js`: the website.
- `streamlit_app.py`: the same website as a Streamlit app, with a page where you attack the three agents live. Run it with `streamlit run streamlit_app.py` after `pip install -r requirements.txt`.
- `engine.js`: finds every way in, and the cheapest set of limits that closes them all.
- `guard.py`, `guard.js`: the guard that enforces the limits between your agents and their tools, in Python and JavaScript. Both read the same `policy.json`.
- `examples/langchain_shop.py`: three LangChain agents behind the guard.
- `policy.js`: turns the chosen limits into rules for the guard.
- `guess.js`: first guess at what a tool can do, from its name, description and inputs.
- `presets.js`: the examples and the list of common tools.

## Checks

`npm test` checks the engine and `guard.js`. `npm run test:python` checks `guard.py`. Among other things they:

- compare two separate safety checks on 4,000 random setups,
- compare the answer with every possible combination on 250 setups, to be sure it is the cheapest,
- let 2,000 random attackers loose on the guard,
- play 3,000 random pieces of work through both guards, which must decide the same every time,
- run three LangChain agents with a stand-in model that obeys every instruction it reads: without the guard data is stolen, with it nothing gets out. This needs `langchain`; without it the test is skipped. It has not been run with a real AI model.

After changing `guard.py`, run `npm run build` so the website hands out the new one.

`node test/bench.mjs` scores `guess.js` on [trifecta-bench](https://github.com/corteus/trifecta-bench) (labels by Corteus, CC BY 4.0). It needs the internet. First try: 6 of 7 dangerous setups for the right reason, 1 false alarm in 6 safe ones. After two fixes made with the answers known: 7 of 7 and none.

## What it does not do

It is only as right as the abilities you tick. It does not find bugs inside a tool, stolen passwords or dishonest colleagues. Values in a fixed form can still be picked by a stranger and must be checked. A list of approved places is checked against addresses and links, not against data hidden in other ways, such as in the wording of a message to an approved place.
