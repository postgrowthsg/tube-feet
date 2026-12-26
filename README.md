# Tube Feet

A live group decision tool for in-person gatherings, inspired by how a sea star’s tube feet coordinate without a brain.

Everyone in the room is one tube foot. On their own phone, each person drags their foot towards the option they want. On the projected wall, a sea star crawls towards a decision, moved only by everyone’s separate pulls. Each round opens with an 8-second blind pull, so first instincts are recorded before anyone sees the room. Pulls fade to half unless renewed, so you can watch the room change its mind.

Built for Postgrowth Singapore.

## Pages

| Page | Who | What |
|---|---|---|
| `index.html?s=CODE` | Participants (phones) | Join with a nickname, suggest, sort, pull |
| `wall.html?s=CODE` | Projector laptop | The sea star. No nicknames or numbers |
| `host.html` | Facilitator (phone or laptop) | Create sessions, queue questions, run each phase |
| `results.html?s=CODE` | Facilitator | Per-foot timeline, blind vs final, CSV export |

Facilitator pages need the facilitator Google account. Participants sign in invisibly (Firebase anonymous auth).

## How it works

- Plain HTML, CSS and JavaScript, no build step. Firebase Realtime Database for live sync.
- The wall runs the physics and decides when a round ends.
- Privacy is enforced by `database.rules.json`: participants can only write their own foot, and nicknames, pulls, suggestions and votes are readable only by the facilitator. To change the rules, paste the file into Firebase console → Realtime Database → Rules → Publish.
- The Firebase config in `js/fb.js` is public by design; the rules protect the data.
