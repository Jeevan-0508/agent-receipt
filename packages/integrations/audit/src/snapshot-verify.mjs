import {webcrypto} from 'node:crypto';
import {authenticateSnapshot} from './snapshot-schema.mjs';
export const verifySignedSnapshot=(snapshotText,anchorText)=>authenticateSnapshot(snapshotText,anchorText,webcrypto);
