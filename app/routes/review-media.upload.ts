import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { receiveLocalReviewMedia } from "../reviews/storage.server";

export async function action({ request }: ActionFunctionArgs | LoaderFunctionArgs) {
  try { return await receiveLocalReviewMedia(request); }
  catch { return new Response("Attachment link expired or upload unavailable", { status: 400 }); }
}

// React Router dispatches CORS OPTIONS requests through the resource loader.
export const loader = action;
