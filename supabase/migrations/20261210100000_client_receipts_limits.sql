-- =====================================================================
-- Receipts bucket: size and type limits (2026-12-10)
-- =====================================================================
-- Clients now upload bank receipts as PDF as well as photos. The app
-- already shrinks photos (~300 KB) and refuses PDFs over 10 MB; this
-- puts the same limit on the server, so an old or modified app cannot
-- store large or unrelated files.
-- Already-stored files are not affected.
-- =====================================================================

update storage.buckets
set file_size_limit = 10 * 1024 * 1024,
    allowed_mime_types = array[
      'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/gif',
      'application/pdf'
    ]
where id = 'client-receipts';

-- Check: one row, 10485760, true
select file_size_limit,
       'application/pdf' = any(allowed_mime_types) as pdf_allowed
from storage.buckets
where id = 'client-receipts';
