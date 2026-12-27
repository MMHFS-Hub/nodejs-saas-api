# SaaS API

The backend of a subscription app: accounts, teams with roles, and payments with Stripe.
Node.js, TypeScript and PostgreSQL, with 44 tests.

![The docs page, open at the route that invites someone to a team](docs/api-docs.webp)

> Demo project. It fits the [SaaS dashboard](https://github.com/MMHFS-Hub/nextjs-saas-dashboard), which you can [try live](https://mmhfs-hub.github.io/nextjs-saas-dashboard/).

## What it does

- **Accounts:** sign up, sign in, sign out
- **Teams:** invite people by email as admin or viewer, change roles, remove people
- **Payments:** a team pays for a plan on a Stripe page, and changes or cancels it in the Stripe portal
- **Limits:** each plan has a number of seats, and an invitation needs a free one
- **Docs:** every route is on `/docs`, where you can also try it

## What it protects against

Each point has a test.

| What could go wrong                                    | What happens here                                             |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| Someone guesses passwords                              | After 10 tries in a minute, the answer is "too many requests" |
| Someone wants to know who has an account               | A wrong password and an unknown email get the same answer     |
| Someone reads the database                             | Passwords and sessions are saved as hashes only               |
| Another website uses the session of a person signed in | The request is refused                                        |
| Someone opens the address of another team              | The same answer as for a team that does not exist             |
| The last owner leaves, and nobody can manage the team  | Not possible before someone else is owner                     |
| Someone sends a fake "payment is done" message         | Only messages with the signature of Stripe count              |
| Stripe sends the same message twice, or in wrong order | The second one, or the older one, changes nothing             |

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

| Command               | What it does                                     |
| --------------------- | ------------------------------------------------ |
| `npm test`            | Runs the 44 tests. They need no database         |
| `npm run types`       | Checks the types                                 |
| `npm run db:generate` | Writes a database step after a change of a table |
| `npm start`           | Starts the server for real use                   |

## How it is built

Fastify, Zod, Drizzle and the Stripe SDK. Node runs the TypeScript files itself, so there is no build step.

```
src/auth/      accounts, passwords and sessions
src/teams/     who may do what, members and invitations
src/billing/   plans, Stripe pages and Stripe messages
src/db/        tables and connection
migrations/    the steps that create the tables
tests/         the whole app, on a real PostgreSQL engine in memory
```

Three choices worth a look:

- **The tests use the real thing.** Real routes, real SQL and real Stripe signatures. Only Stripe's servers and the email service are replaced. See `tests/helpers.ts`.
- **The Stripe message decides who has paid,** not the page the customer comes back to. A message is marked as done in the same step that changes the plan. See `src/billing/webhook.ts`.
- **Two people can't take the last seat at the same moment.** The team is held until the change is saved. See `src/teams/access.ts`.

## What a real product adds

An email service for the invitations, a page for forgotten passwords, sign-in with Google, and the tables of your own app. I can build that for you, together with the website or dashboard in front of it.

**Muhammad Hammad**, full stack developer: [Fiverr](https://www.fiverr.com/hammadwebexpert) · [CodesKitchen](https://codeskitchen.com) · [more projects](https://github.com/MMHFS-Hub)

## License

[MIT](LICENSE). Use the code as you like.
