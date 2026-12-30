# Review attachment storage

New review photos/videos are stored on the app server, outside the public directory. The existing `product_reviews.media` JSON column stores file references; binary files are not put in MySQL. No database migration is needed for this storage change.

## Deployment

1. Provision a persistent directory owned by the OS user running the app. Set the app environment:

   ```dotenv
   REVIEW_MEDIA_DIR=/var/lib/pickwise/review-media
   SHOPIFY_APP_URL=https://your-app-domain.example
   ```

   The directory must survive app deployments and restarts. With Docker, mount a persistent volume at that path; do not store it in the container's writable layer. All app workers/instances must use the same shared filesystem. Include the directory and database in backups.

2. Allow HTTPS `PUT` and `OPTIONS` requests to `/review-media/upload` and `GET`/`HEAD` to `/review-media/file` on the app domain. Large photos/videos are sent as **512 KiB raw chunks**, fitting below the usual Nginx 1 MiB request cap; increasing Nginx's upload limit is not required. The server streams parts back into the original file and checks its full size and signature before accepting it. Do not put an interactive login or CDN cache in front of these routes: short-lived signed links authorize them.

3. Build/deploy/restart the backend and deploy the theme extension, then refresh the storefront. Both changes are required for the current submission flow. The new backend still supports older storefront submission requests. With an older backend, the new extension waits for uploads to finish before showing success.

4. Verify an uploaded photo and MP4 remain visible in the admin, appear on the storefront after approval, download from the admin's **Photos/videos** popup, and survive a backend restart. New uploads must not appear in Shopify Content → Files. Delete the test review and verify only its files disappear.

Production uploads fail with a clear error if `REVIEW_MEDIA_DIR` is missing or not writable. There is no fallback to Shopify Files. Local development defaults to the ignored `.data/review-media` directory.

## Existing reviews

Existing Shopify-hosted attachments continue to display and retain their existing deletion behavior. They are not automatically copied or deleted. Keep the existing Files permissions while those reviews remain. New review uploads use app storage exclusively.

## Upload and access behavior

The authenticated app proxy checks the store, plan, origin, product and login settings before issuing upload permits. On submission, the server saves the text/rating as a pending review and its expected attachment references. Only after that succeeds does the storefront show the submitted confirmation, hide the form fields/previews and stop the button loader. Files then upload in the background without progress messages; completion attaches them to the existing review rather than creating another review. If an upload fails, the text/rating remain saved and an attachment-specific error can be shown.

Uploads go directly to the app server, with the same limits: up to five attachments including one video; photos up to 5 MiB and video up to 25 MiB. The server checks signed size/MIME constraints and basic file signatures, and streams uploads to disk instead of buffering an entire video in memory. Each chunk's index and exact length are checked against the signed total file size. An interrupted chunk request is retried once. Incomplete files are not exposed as playable attachments. Pending attachments are refreshed in the admin and on approved review cards with the existing bounded polling.

Background uploads run in the current browser page. Closing/reloading the page or losing the connection can interrupt files that have not finished uploading; the already-saved review text/rating remain safe. This is not a server-side upload queue or a cross-page resumable upload system.

Attachments stay in a private staging folder until review submission. Pending/rejected attachment links are issued by the authenticated admin page; public links are issued only for approved reviews. Media links expire after 24 hours. Videos support byte ranges for seeking. Original videos are served without Shopify transcoding, so playback depends on the uploaded codec/browser; MP4 with H.264/AAC is recommended for broad compatibility. Admin downloads retain the original file.

Deleting a review removes its unshared attachments before deleting the review record and cancels unfinished uploads so background completion cannot recreate them. Missing files allow a retry. Other reviews' files and other Shopify content are left alone.

## Abandoned upload cleanup

Schedule this daily with the same storage environment and OS user as the app:

```sh
REVIEW_MEDIA_DIR=/var/lib/pickwise/review-media node scripts/cleanup-review-media.mjs
```

It deletes staging batches older than 24 hours (upload permits expire after 20 minutes), including abandoned uploads and leftover locks. It never removes the committed `files` directory. The command has no dependency on development packages.
