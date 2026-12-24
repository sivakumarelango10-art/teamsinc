/** Brings a document from Google Drive into the knowledge base: as a draft, in a space where this person may write. */
import { operate } from './connectorService.js';
import { createArticle } from './knowledgeService.js';
import { httpError } from '../utils/httpError.js';

const MAX_ARTICLE = 200_000;
export async function importDocument(user, { fileId, integrationId, spaceId, folderId, category }) {
  const file = await operate(user, 'drive', 'read', { fileId }, { integrationId });
  if (!file.text) throw httpError(409, 'This document has no text.');
  if (file.text.length > MAX_ARTICLE) throw httpError(413, 'This document is too long for one article (200,000 characters).');
  const { id, title } = await createArticle(user, { spaceId, folderId, category, title: file.name.replace(/\.(md|txt|docx?)$/i, '').slice(0, 200).padEnd(2, ' ').trim() || 'Document', body: file.text, tags: ['google drive'], note: `Imported from Google Drive: ${file.link}`.slice(0, 500) });
  return { id, title };
}
