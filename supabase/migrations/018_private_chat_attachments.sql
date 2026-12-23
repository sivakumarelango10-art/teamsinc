-- Files in a public bucket open for anyone who has the link, whatever the storage policies say.
-- The app uses signed links, which keep working. Deletes and moves no files.
UPDATE storage.buckets SET public = false WHERE id = 'chat-attachments';
