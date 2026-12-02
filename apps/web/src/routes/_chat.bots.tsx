import { createFileRoute } from "@tanstack/react-router";

import { BotsPage, type BotsSearch } from "../components/bots/BotsPage";

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (raw: Record<string, unknown>): BotsSearch => {
    if (typeof raw.room === "string" && raw.room.trim()) {
      return { room: raw.room.trim().slice(0, 128) };
    }
    return {};
  },
  component: BotsPage,
});
