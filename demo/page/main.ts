/// <reference types="vite/client" />
import "@fontsource-variable/funnel-display";
import "@fontsource-variable/funnel-sans";
import "@fontsource-variable/geist-mono";
import "./style.css";
import type { AttackId } from "../server/attacks.ts";
import type { ToPage, ToWorker } from "../server/worker.ts";
import type { Statement } from "../server/world.ts";
import { Machine } from "./machine.ts";
import { clink, setSound, wantsSound } from "./sound.ts";
import { glassOf, GLASSES } from "./glasses.ts";
import { TEXTS } from "./texts.ts";

const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const make = (tag: string, className = "", text = "") =>
  Object.assign(document.createElement(tag), { className, textContent: text });

const story = find("#story");
const proof = find("#proof");
const code = find("#code");
const file = find<HTMLAnchorElement>("#file");
const sql = find("#sql");
const values = find("#values");
const speed = find("#speed");

// ---------------------------------------------------------------- the machine

const machine = new Machine(
  find("#stage"),
  find<HTMLCanvasElement>("#marbles"),
  find("#photo"),
  find("#glass"),
);
const labels = GLASSES.map(({ code, name }) => {
  const label = make("div", "label");
  label.append(
    make("b", "", "0"),
    make("span", "code", code),
    make("span", "name", name),
  );
  find("#labels").append(label);
  return label;
});
const place = () => {
  machine.onPlace = (places, pitch) => {
    // Between narrow glasses there is no room for a number and its name.
    find("#labels").dataset["show"] =
      pitch >= 150 ? "all" : pitch >= 108 ? "names" : "codes";
    places.forEach(({ x, y }, i) => {
      labels[i]!.style.translate = `calc(${x}px - 50%) ${y}px`;
    });
  };
};
place();
machine.onCount = (glass) => {
  labels[glass]!.firstElementChild!.textContent = String(machine.counts[glass]);
  labels[glass]!.toggleAttribute("data-full", machine.counts[glass]! > 0);
};
machine.onSound = clink;
window.dispatchEvent(new Event("resize"));

// ---------------------------------------------------------------- the attacks

const buttons = new Map<AttackId, HTMLButtonElement>();
for (const { id, title, line } of TEXTS) {
  const button = make("button", "attack") as HTMLButtonElement;
  button.type = "button";
  button.disabled = true;
  button.dataset["attack"] = id;
  button.append(make("strong", "", title), make("span", "", line));
  button.addEventListener("click", () => {
    start(id);
    if (window.innerWidth < 1024)
      window.scrollTo({ top: 0, behavior: "smooth" });
  });
  const item = make("li");
  item.append(button);
  find("#attacks").append(item);
  buttons.set(id, button);
}

const worker = new Worker(new URL("../server/worker.ts", import.meta.url), {
  type: "module",
});
let run = 0;

function start(id: AttackId) {
  const text = TEXTS.find((one) => one.id === id)!;
  run += 1;
  machine.empty();
  buttons.forEach((button, key) =>
    button.setAttribute("aria-pressed", String(key === id)),
  );
  story.textContent = `${text.line}. They are on their way.`;
  proof.textContent = "";
  speed.textContent = "";
  find("#heading").textContent = text.heading ?? "What stops it";
  code.textContent = text.code.text;
  file.textContent = text.code.name;
  file.href = text.code.link;
  showSql(null, id);
  worker.postMessage({
    run,
    attack: id,
    sql: text.sql || "-",
  } satisfies ToWorker);
}

function showSql(statement: Statement | null, id: AttackId) {
  if (id === "payment") {
    sql.textContent =
      "Nothing. The fakes are refused before the database hears of them.";
    sql.dataset["none"] = "";
    values.textContent = "";
    return;
  }
  delete sql.dataset["none"];
  sql.textContent = statement ? tidy(statement.text) : "";
  values.textContent = (statement?.values ?? [])
    .map((value, i) => (i < 3 ? `$${i + 1} = ${short(value)}` : "…"))
    .slice(0, 4)
    .join("   ");
}

/** Without the quotes that a program writes, a statement is easier to read. */
const tidy = (text: string) =>
  text
    .replaceAll('"', "")
    .replace(/\b(\w+)\.(?=\w)/g, "")
    .replace(/from (\w+) \1\b/, "from $1")
    .replace(/ returning .+$/, " returning …")
    .replace(
      / (from|where|inner join|values|on conflict|order by|limit|for update|returning) /g,
      "\n$1 ",
    )
    .replace(/ for update$/, "\nfor update");
/** Ids and hashes are long, and their first letters are enough to know them again. */
const short = (value: unknown) => {
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[0-9a-f-]{36,64}$/.test(text)) return `${text.slice(0, 8)}…`;
  return text.length > 34 ? `${text.slice(0, 32)}…` : text;
};

worker.onmessage = ({ data }: MessageEvent<ToPage>) => {
  if (data.is === "ready") {
    buttons.forEach((button) => (button.disabled = false));
    find("#status").textContent =
      `Server and database started in ${(data.ms / 1000).toFixed(1)} seconds`;
    start("day");
    return;
  }
  if (data.is === "failed") {
    story.textContent =
      "The server could not start in this browser. The code and its tests are on GitHub.";
    return;
  }
  if (data.run !== run) return;
  if (data.is === "seen") {
    const { status, replayed } = data.seen;
    const glass = glassOf(status);
    machine.add(glass, glass < 5 ? "red" : replayed ? "white" : "blue");
    return;
  }
  const id = TEXTS.find(
    (one) => buttons.get(one.id)?.ariaPressed === "true",
  )!.id;
  story.textContent = data.outcome.story;
  proof.textContent = data.outcome.proof;
  showSql(data.sql, id);
};

// ---------------------------------------------------------------- sound

const sound = find<HTMLButtonElement>("#sound");
const showSound = () => {
  sound.setAttribute("aria-pressed", String(wantsSound()));
  sound.textContent = wantsSound() ? "Sound on" : "Sound off";
};
sound.addEventListener("click", () => {
  setSound(!wantsSound());
  showSound();
});
showSound();
