import { withChannelErrors } from "@/lib/channels/errors";
import { createChannel, listChannels } from "@/lib/channels/store";
import { isRecord } from "@/lib/type-guards";

/** GET /api/channels — every channel, archived ones last. */
export async function GET() {
  return Response.json({ channels: listChannels() });
}

/** POST /api/channels { name, topic? } — create a channel (400 invalid_name/invalid_topic, 409 name_taken). */
export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  const input = isRecord(body) ? body : {};
  return withChannelErrors(() => Response.json(createChannel({ name: input.name, topic: input.topic }), { status: 201 }));
}
