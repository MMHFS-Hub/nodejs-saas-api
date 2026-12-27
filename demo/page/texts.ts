import type { AttackId } from "../server/attacks.ts";
import accessCode from "../../src/teams/access.ts?raw";
import appCode from "../../src/app.ts?raw";
import authCode from "../../src/auth/routes.ts?raw";
import keyCode from "../../src/keys/routes.ts?raw";
import logCode from "../../src/audit/log.ts?raw";
import onceCode from "../../src/safety/once.ts?raw";
import stripeCode from "../../src/billing/webhook.ts?raw";

const REPO = "https://github.com/MMHFS-Hub/nodejs-saas-api";

type Code = { name: string; link: string; text: string };

/** A line with nothing but a closing bracket. */
const END = /^ *}$/;

/** Cuts a piece out of the real file, so the page can never show old code. */
function piece(
  path: string,
  file: string,
  from: string,
  to: string | RegExp,
): Code {
  const lines = file.split("\n");
  const first = lines.findIndex((line) => line.includes(from));
  const isLast = (line: string) =>
    typeof to === "string" ? line.includes(to) : to.test(line);
  const last = lines.findIndex((line, i) => i >= first && isLast(line));
  if (first < 0 || last < 0) throw new Error(`Not in ${path}: ${from}`);
  const part = lines.slice(first, last + 1);
  const indent = Math.min(
    ...part.filter(Boolean).map((line) => line.search(/\S/)),
  );

  return {
    name: path,
    link: `${REPO}/blob/main/${path}#L${first + 1}-L${last + 1}`,
    text: part.map((line) => line.slice(indent)).join("\n"),
  };
}

type Text = {
  id: AttackId;
  title: string;
  line: string;
  /** What stands above the code, if it isn't "What stops it". */
  heading?: string;
  code: Code;
  /** The statement to show, and what to say when there is none. */
  sql: string;
};

export const TEXTS: Text[] = [
  {
    id: "day",
    title: "An ordinary day",
    line: "96 requests from people who belong here",
    heading: "What checks it",
    code: piece(
      "src/app.ts",
      appCode,
      "await api.register(helmet);",
      "runOnce(api, db);",
    ),
    sql: 'inner join "teams"',
  },
  {
    id: "guess",
    title: "Guess the password",
    line: "60 tries with common passwords",
    code: piece(
      "src/auth/routes.ts",
      authCode,
      "/** Ten tries a minute",
      "const slowDown",
    ),
    sql: 'from "users" "users"',
  },
  {
    id: "payment",
    title: "Fake a payment",
    line: "30 messages that pretend to be Stripe",
    code: piece("src/billing/webhook.ts", stripeCode, "try {", END),
    sql: "",
  },
  {
    id: "spy",
    title: "Read another team's data",
    line: "40 addresses, and one of them is real",
    code: piece(
      "src/teams/access.ts",
      accessCode,
      "// An outsider gets the same answer",
      END,
    ),
    sql: 'from "memberships" where',
  },
  {
    id: "owner",
    title: "Make yourself the owner",
    line: "24 requests from someone who may only look",
    code: piece(
      "src/teams/access.ts",
      accessCode,
      "if (RANK[caller.role] < RANK[lowest])",
      END,
    ),
    sql: 'from "memberships" where',
  },
  {
    id: "seat",
    title: "Grab the last seat",
    line: "40 invitations in the same moment",
    code: piece(
      "src/teams/access.ts",
      accessCode,
      "export async function lockTeam",
      '.for("update")',
    ),
    sql: "for update",
  },
  {
    id: "double",
    title: "Pay 25 times at once",
    line: "One payment, sent again and again",
    code: piece(
      "src/safety/once.ts",
      onceCode,
      "const [mine] = await db",
      ".returning();",
    ),
    sql: 'insert into "answers"',
  },
  {
    id: "sql",
    title: "Smuggle in SQL",
    line: "24 commands, hidden in names and links",
    code: piece(
      "src/keys/routes.ts",
      keyCode,
      ".insert(apiKeys)",
      ".returning();",
    ),
    sql: 'insert into "api_keys"',
  },
  {
    id: "log",
    title: "Rewrite history",
    line: "12 changes in the middle of the log",
    code: piece(
      "src/audit/log.ts",
      logCode,
      "// A line that is gone leaves a hole",
      END,
    ),
    sql: 'update "audit_log"',
  },
];
