import { withChannelErrors } from "@/lib/channels/errors";
import { channelIdOr404 } from "@/lib/channels/route-utils";
import { addMember, removeMember, updateMember } from "@/lib/channels/store";
import { isRecord } from "@/lib/type-guards";

type Params = { params: Promise<{ id: string }> };

/** POST /api/channels/[id]/members { sessionId, wakeMode? } — add a session (409 member_exists). */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const body: unknown = await req.json().catch(() => null);
  const input = isRecord(body) ? body : {};
  return withChannelErrors(() => Response.json(addMember(channelIdOr404({ id }), { sessionId: input.sessionId, wakeMode: input.wakeMode }), { status: 201 }));
}

/** PATCH /api/channels/[id]/members { sessionId, wakeMode } — change a member's wake mode (404 member_not_found). */
export async function PATCH(req: Request, { params }: Params) {
  const { id } = await params;
  const body: unknown = await req.json().catch(() => null);
  const input = isRecord(body) ? body : {};
  return withChannelErrors(() => Response.json(updateMember(channelIdOr404({ id }), { sessionId: input.sessionId, wakeMode: input.wakeMode })));
}

/** DELETE /api/channels/[id]/members?sessionId= — remove a member. */
export async function DELETE(req: Request, { params }: Params) {
  const { id } = await params;
  const sessionId = new URL(req.url).searchParams.get("sessionId");
  return withChannelErrors(() => {
    removeMember(channelIdOr404({ id }), sessionId);
    return new Response(null, { status: 204 });
  });
}
