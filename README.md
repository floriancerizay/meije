# Meije

A push-your-luck dice game for the browser. The mechanics are those of Sid Sackson's *Can't Stop*. 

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