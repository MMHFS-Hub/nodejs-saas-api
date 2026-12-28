# Darban

The backend of a subscription app: accounts, teams with roles, payments, API keys and messages to other programs.
You are welcome to attack it.

**[Try to break it](https://mmhfs-hub.github.io/nodejs-saas-api/)**

[![Requests run as marbles through a machine of oak, brass and glass. Red ones drop out at the gates, blue ones reach the last glass](docs/darban.webp)](https://mmhfs-hub.github.io/nodejs-saas-api/)

On this page the server from `src/` and a PostgreSQL database run inside your browser. Pick an ordinary day or one of eight attacks, and every request becomes a marble. The numbers come from the answers of the server, not from a script.

> My own project. Darban is Urdu for doorkeeper. Nobody can sign up or pay here.

## What it does

- **Accounts:** sign up, sign in, sign out
- **Teams:** invite people by email as admin or viewer, change roles, remove people
- **Payments:** a team pays for a plan on a Stripe page, and changes or cancels it in the Stripe portal
- **Limits:** each plan has a number of seats, and an invitation needs a free one
- **API keys:** programs sign in with a key that may only read, or also write
- **Messages:** other programs hear when someone joins or a plan changes
- **Log:** who did what and when, for the admins of a team
- **Docs:** every route is on `/docs`, where you can also try it

## What makes it hard

**Paying 25 times at once costs once.** With the header `Idempotency-Key`, a request can be sent as often as needed. The first one runs. The copies wait and get the same answer, even if they arrive in the same moment on another server. See [`src/safety/once.ts`](src/safety/once.ts).

**Two people can't take the last seat.** When 40 invitations arrive in the same moment, one gets it. The team is held until the change is saved. See [`src/teams/access.ts`](src/teams/access.ts).

**The log notices when somebody changes it.** Every line carries the hash of the line before it, so a changed or missing line breaks the chain, and the check says where. See [`src/audit/log.ts`](src/audit/log.ts).

**No message gets lost.** A message to another program is saved in the same step as the change it tells about. It is signed like the messages of Stripe, and tried up to 7 times within 8 hours. It never goes to an address inside the own network, also not when a name changes its address on the way. See [`src/webhooks/`](src/webhooks).

**The Stripe message decides who has paid,** not the page that the customer comes back to. A message is marked as done in the same step that changes the plan. See [`src/billing/webhook.ts`](src/billing/webhook.ts).

**The whole backend fits into a browser tab.** PostgreSQL runs as WebAssembly, and a few small files stand in for the parts of Node that a browser doesn't have. Not one line in `src/` is different. See [`demo/`](demo).

## What it protects against

Each point has a test.

| What could go wrong                                    | What happens here                                             |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| Someone guesses passwords                              | After 10 tries in a minute, the answer is "too many requests" |
| Someone wants to know who has an account               | A wrong password and an unknown email get the same answer     |
| Someone reads the database                             | Passwords, sessions and API keys are saved as hashes only     |
| Another website uses the session of a person signed in | The request is refused                                        |
| Someone opens the address of another team              | The same answer as for a team that does not exist             |
| Somebody finds an API key                              | It can't make new keys, and stops working when it is removed  |
| The last owner leaves, and nobody can manage the team  | Not possible before someone else is owner                     |
| Someone sends a fake "payment is done" message         | Only messages with the signature of Stripe count              |
| Stripe sends the same message twice, or in wrong order | The second one, or the older one, changes nothing             |
| Someone uses the server to reach machines behind it    | Addresses inside the own network are refused                  |

## Run it on your computer

You need Node.js 22.18 or newer, and Docker for the database.

```bash
npm install
cp .env.example .env
docker compose up -d --wait
npm run db:migrate
npm run dev
```

Then open http://localhost:4000/docs.

The payment pages need your own keys from Stripe in `.env`. To get the Stripe messages on your computer, run `stripe listen --forward-to localhost:4000/stripe/webhook`.

| Command                | What it does                                     |
| ---------------------- | ------------------------------------------------ |
| `npm test`             | Runs the 95 tests. They need no database         |
| `npm run test:browser` | Tries all eight attacks in real Chrome           |
| `npm run types`        | Checks the types                                 |
| `npm run db:generate`  | Writes a database step after a change of a table |
| `npm start`            | Starts the server for real use                   |
| `npm run demo`         | Opens the marble machine on your computer        |

## How it is built

Fastify, Zod, Drizzle and the Stripe SDK. Node runs the TypeScript files itself, so there is no build step.

```
src/auth/      accounts, passwords and sessions
src/teams/     who may do what, members and invitations
src/billing/   plans, Stripe pages and Stripe messages
src/keys/      API keys for programs
src/safety/    requests that run only once
src/webhooks/  signed messages to other programs
src/audit/     the log and its check
src/db/        tables and connection
migrations/    the steps that create the tables
demo/          the marble machine: server and database in a browser
tests/         the whole app, on a real PostgreSQL engine in memory
```

**The tests use the real thing.** Real routes, real SQL and real Stripe signatures. Only Stripe's servers, the email service and the internet are replaced. See `tests/helpers.ts`. The ordinary day and the eight attacks of the page are tests as well, so the page can't promise more than the server does.

## What a real product adds

An email service for the invitations, a page for forgotten passwords, sign-in with Google, and the tables of your own app. The newest hash of the log should also go to a second place once a day: then not even somebody with full access to the database could write the whole log again.

It fits the [SaaS dashboard](https://github.com/MMHFS-Hub/nextjs-saas-dashboard), which you can [try live](https://mmhfs-hub.github.io/nextjs-saas-dashboard/).

Made by **Muhammad Hammad**, full stack developer. See his [other projects](https://github.com/MMHFS-Hub).

## License

[MIT](LICENSE). Use the code as you like.
