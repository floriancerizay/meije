# Meije

A push-your-luck dice game for the browser. The mechanics are those of Sid Sackson's *Can't Stop*. 

## Playing

- 2 to 4 players on one screen, each human or computer (cautious, balanced, intrepid: only stops on a summit, or perceptive: solves each turn exactly against an estimate of everyone's chances).
- Online: any seat can be set to "online". The host creates the game and sends one link; each guest opens it, picks a name and takes the next free seat; the host starts when ready, and seats still empty go to the computer. Browsers connect directly to the host (WebRTC, via the public PeerJS broker; no server of our own). The host's device runs the game and the computer players; guests only send moves. Anyone can reload the page and the game resumes; if a guest does not come back, the host can hand their seat to the computer.
- To win: claim 3 summits.
- Each player has 9 markers: a climber can only open a new route while a marker is left to place there.
- Three optional variants: **leapfrog** (climbers skip over cells held by opponents), **no shared stop** (you cannot stop while a climber shares a cell with an opponent; cannot be combined with leapfrog, where cells are never shared) and **goal by player count** (5 summits or 3 neighbouring ones with 2 players, 4 with 3 players, 3 with 4 players).
- "Cordées": each player's rope is drawn up to their markers, the current climb is dotted, and claimed routes and summit flags take the owner's colour.
- The game is saved in the browser and survives a reload.
- Full screen from the header where supported; on iPhone, add the page to the home screen instead.

## Development

```sh
npm install
npm run dev      # dev server
npm test         # rules, computer players, online protocol
npm run build    # static site in dist/
```

To test online play without the public broker, run a local PeerJS server and point a build at it:

```sh
npx peerjs --port 9000
VITE_PEER_HOST=localhost VITE_PEER_PORT=9000 npx vite build --outDir /tmp/meije-online
```