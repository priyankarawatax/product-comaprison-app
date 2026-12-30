import type { LoaderFunctionArgs } from "react-router";
import { serveLocalReviewMedia } from "../reviews/storage.server";

export async function loader({ request }: LoaderFunctionArgs) {
  try { return await serveLocalReviewMedia(request); }
  catch { return new Response("Attachment link expired or is invalid", { status: 403 }); }
}
