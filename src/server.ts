import Stripe from "stripe";
import { buildApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { connect } from "./db/client.ts";
import type { Email, Services } from "./services.ts";
import { startDelivering } from "./webhooks/messages.ts";
import { postOutside } from "./webhooks/post.ts";

const config = readConfig();
const { db, close } = connect(config.DATABASE_URL);

const services: Services = {
  config,
  db,
  stripe: new Stripe(config.STRIPE_SECRET_KEY),
  sendEmail,
  post: postOutside,
};

const app = await buildApp(services, {
  logger: { redact: ["req.headers.cookie", "req.headers.authorization"] },
});
const stopDelivering = startDelivering(services, (error) =>
  app.log.error(error),
);

await app.listen({ port: config.PORT, host: "0.0.0.0" });

// Finish the open requests before the server stops, for example at a new version.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    stopDelivering();
    await app.close();
    await close();
  });
}

/** Connect your email service here. Until then, the text is in the log. */
async function sendEmail({ to, subject, text }: Email) {
  app.log.info({ to, subject, text }, "email");
}
