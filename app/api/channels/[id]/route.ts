import { withChannelErrors } from "@/lib/channels/errors";
import { channelIdOr404 } from "@/lib/channels/route-utils";
import { deleteChannel, getChannel, updateChannel } from "@/lib/channels/store";
import { isRecord } from "@/lib/type-guards";

type Params = { params: Promise<{ id: string }> };

/** GET /api/channels/[id] — the channel with its members (404 channel_not_found). */
export async function GET(_req: Request, { params }: Params) {
  const { id } = await params;
  return withChannelErrors(() => Response.json(getChannel(channelIdOr404({ id }))));
}

/** PATCH /api/channels/[id] { name?, topic?, archived?, lastReadId? } — `lastReadId` only moves forward. */
export async function PATCH(req: Request, { params }: Params) {
  const { id } = await params;
  const body: unknown = await req.json().catch(() => null);
  const patch = isRecord(body) ? body : {};
  return withChannelErrors(() => Response.json(updateChannel(channelIdOr404({ id }), patch)));
}

/** DELETE /api/channels/[id] — the channel, its members and its history. */
export async function DELETE(_req: Request, { params }: Params) {
  const { id } = await params;
  return withChannelErrors(() => {
    deleteChannel(channelIdOr404({ id }));
    return new Response(null, { status: 204 });
  });
}
