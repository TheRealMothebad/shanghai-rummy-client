# Shanghai Rummy: client

The browser UI for our family's version of Shanghai Rummy, a rummy game for 2 to 10 players over ten
rounds. This repository is published with GitHub Pages at
[shanghai.umbriac.com](https://shanghai.umbriac.com), and talks to the game server at
`shanghai-api.umbriac.com`.

It holds the contents of the `client/` directory of the main project, which also contains the server,
the shared game rules and the full written rules of the game.

## The game

Every player is dealt eleven cards each round, and each of the ten rounds sets a contract you must
lay down to go down: two sets of three in round one, a set and a run in round two, and on up to three
runs of five in round ten. Jokers and twos are wild. On your turn you draw, lay down your contract or
lay cards off onto any meld on the table, and discard. If you aren't up you may buy the discard
instead, three times a round, at the cost of an extra card from the deck. A round ends the moment
someone runs out of cards, everyone else scores the cards left in their hand, and the lowest total
after the tenth round wins.

## How it works

Plain HTML, CSS and JavaScript as ES modules, with no build step and no dependencies.

```
index.html, index.js, lobby.css    choose a username, then join or create a game
game.html, game.js, table.css      the waiting room and the card table
drag.js                            dragging with mouse, touch or pen (Pointer Events)
fx.js                              animation: each render glides every card from its old spot to its new one
cards.js                           card faces and backs
config.js                          where the server is (?server=http://host:port overrides it)
rules.js                           the game rules, bundled from the main project's shared code
demo.js                            an offline game against bots: game.html?demo
```

The rules in `rules.js` are the same code the server runs. The server sends what happened on each move,
with other players' hidden cards removed, and the client applies it to its own copy of the game to stay
in step. `rules.js` is generated, so change the rules in the main project rather than here, and deploy
the server and this client together when they change.

## Credits

The game, its rules and the direction are John Umbriac's. The code was written by Claude, Anthropic's AI
model, working to John's direction.
