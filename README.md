# Meije

A push-your-luck dice game for the browser. The mechanics are those of Sid Sackson's *Can't Stop*. 

## Playing

- 2 to 4 players on one screen, each human or computer (cautious, balanced, intrepid: only stops on a summit, or perceptive: solves each turn exactly against an estimate of everyone's chances).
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
npm test         # rules and computer players
npm run build    # static site in dist/
```