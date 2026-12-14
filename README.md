# Nomon-One-Click

## Run locally

From this directory:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the OneClick keyboard](http://127.0.0.1:8000/html/oneclick.html). The browser uses the shared JavaScript engine directly; Node is not needed to use the page. The normal page still uses the existing remote prediction services and needs those services to respond.

## Single-switch experiment

Open [single-switch mode](http://127.0.0.1:8000/html/oneclick.html?switch=single) with a switch mapped to Space.

1. Press when the Alphabet or Words hand reaches 12. The outline shows which group a press will choose.
2. In Alphabet, press once per letter at noon. Each press restarts the inactivity countdown.
3. To finish spelling, select the green Words clock in the bottom-right grid cell. This leaves your letters intact. Select a prediction or Undo to return to the group clocks.
4. To back out of either group without selecting anything, let the countdown expire.

When no prediction, Undo or Settings action is available, press directly for letters. The Words countdown starts when fresh predictions arrive. If they take 30 seconds, the keyboard returns to group selection. In Bloom, rest for ten seconds to offer Settings under Words. In Settings, choose Settings then an option, or Done then Space to save.

The group clocks take three seconds per revolution. Append `&groupSeconds=5` for a slower trial (range 1 to 12 seconds). The timeout is three target revolutions, with a minimum of ten seconds in Alphabet and six seconds elsewhere. Switching back to two switches reloads the page and clears the message.

## Shared algorithm module

See [the engine API and architecture](js/oneclick/engine/README.md) for browser/Node imports, events, snapshots, preserved behavior, and future simulator integration.

```sh
npm test                 # deterministic parity/unit tests, no installation needed
npm run example:engine   # run a click/prediction example in Node
```

For the real-browser smoke test, install the development dependency and browser:

```sh
npm install
npx playwright install chromium
npm run test:browser
```

The smoke test uses fixed prediction responses; it works independently of the remote language-model services.

The engine also has a [Node JSON-lines worker](js/oneclick/engine/README.md#pythonnode-worker) for the Python client in the sibling simulator repository. The worker uses the same engine module and is included in `npm test`; it is not part of the browser runtime.
