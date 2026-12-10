import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { healthResponseSchema } from "@cleanbot/shared";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(websocket);

  app.get("/health", async (_request, reply) => {
    const payload = healthResponseSchema.parse({ status: "ok", service: "cleanbot-api" });
    return reply.send(payload);
  });

  app.get("/ws", { websocket: true }, (socket) => {
    socket.send(JSON.stringify({ type: "connected" }));
  });

  return app;
}
