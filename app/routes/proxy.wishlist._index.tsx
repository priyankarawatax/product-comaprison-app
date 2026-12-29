import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const { liquid } = await authenticate.public.appProxy(request);
  return liquid(
    `<main class="page-width pickwise-wishlist-page" data-pickwise-wishlist-page>
      <div class="pickwise-wishlist-page-mount" aria-live="polite">
        <div class="pickwise-wishlist-initial-loader" role="status" aria-label="Loading wishlist" style="display:grid;place-items:center;min-height:220px;width:100%">
          <svg class="pickwise-wishlist-initial-spinner" viewBox="0 0 32 32" width="32" height="32" fill="none" aria-hidden="true" style="width:32px;height:32px">
            <circle cx="16" cy="16" r="13" stroke="currentColor" stroke-width="3" opacity="0.2" />
            <path d="M16 3a13 13 0 0 1 13 13" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
          </svg>
        </div>
      </div>
      <style>
        .pickwise-wishlist-initial-spinner { animation: pickwise-wishlist-initial-spin 0.8s linear infinite; }
        @keyframes pickwise-wishlist-initial-spin { to { transform: rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) { .pickwise-wishlist-initial-spinner { animation: none; } }
      </style>
    </main>`,
    { headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } },
  );
}
