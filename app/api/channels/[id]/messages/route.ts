import { withChannelErrors } from "@/lib/channels/errors";
import { channelIdOr404 } from "@/lib/channels/route-utils";
import { listMessages, postMessage } from "@/lib/channels/store";
import { isRecord } from "@/lib/type-guards";

type Params = { params: Promise<{ id: string }> };

/** GET /api/channels/[id]/messages?before=&after=&limit= — one page, oldest first (400 invalid_cursor). */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const query = new URL(req.url).searchParams;
  return withChannelErrors(() =>
    Response.json(
      listMessages({
        channelId: channelIdOr404({ id }),
        before: query.get("before") ?? undefined,
        after: query.get("after") ?? undefined,
        limit: query.get("limit") ?? undefined,
      }),
    ),
  );
}

/**
 * POST /api/channels/[id]/messages { body, mentions? } — posts as the user. The author is never
 * read from the body: the password gate is what makes this request the user's.
 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const parsed: unknown = await req.json().catch(() => null);
  const input = isRecord(parsed) ? parsed : {};
  return withChannelErrors(() =>
    Response.json(postMessage({ channelId: channelIdOr404({ id }), author: { kind: "user" }, body: input.body, mentions: input.mentions }), { status: 201 }),
  );
}
