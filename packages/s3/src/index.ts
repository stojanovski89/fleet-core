import crypto from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const region = process.env.S3_REGION || 'us-east-1';
const endpoint = process.env.S3_ENDPOINT || undefined;
const publicEndpoint = process.env.S3_PUBLIC_ENDPOINT || endpoint;
const forcePathStyle = process.env.S3_FORCE_PATH_STYLE === 'true';
const accessKeyId = process.env.S3_ACCESS_KEY || '';
const secretAccessKey = process.env.S3_SECRET_KEY || '';

const credentials =
  accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined;

export const s3InternalClient = new S3Client({
  region,
  endpoint,
  forcePathStyle,
  credentials,
});

// Used when signing browser/mobile URLs against a different public hostname (e.g. MinIO locally)
export const s3PublicClient = new S3Client({
  region,
  endpoint: publicEndpoint,
  forcePathStyle,
  credentials,
});

export const DOCUMENTS_BUCKET = process.env.S3_BUCKET_DOCUMENTS || 'fleet-core-documents';
export const ICONS_BUCKET = process.env.S3_BUCKET_ICONS || 'fleet-core-icons';

/**
 * Builds a strictly tenant-isolated S3 object key under `tenants/<orgSlug>/<appKey>/...`
 * with path-traversal protection and random entropy.
 */
export function buildTenantS3Key(
  orgSlug: string,
  appKey: 'permit_vault' | 'drop_bridge' | 'icons',
  scopePath: string,
  originalFilename: string,
): string {
  const safeSlug = orgSlug.toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (!safeSlug) throw new Error('Invalid tenant slug for S3 key');

  const safeScope = scopePath
    .split('/')
    .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, '_'))
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');

  const safeFile = originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file.bin';
  const nonce = crypto.randomBytes(6).toString('hex');
  return `tenants/${safeSlug}/${appKey}/${safeScope || 'general'}/${Date.now()}-${nonce}-${safeFile}`;
}

export async function createPresignedUploadUrl(
  bucket: string,
  key: string,
  contentType: string,
  expiresInSeconds = 300,
): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
  });
  return getSignedUrl(s3PublicClient, command, { expiresIn: expiresInSeconds });
}

export async function createPresignedDownloadUrl(
  bucket: string,
  key: string,
  expiresInSeconds = 180,
  downloadFilename?: string,
): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ...(downloadFilename
      ? { ResponseContentDisposition: `inline; filename="${downloadFilename.replace(/"/g, '')}"` }
      : {}),
  });
  return getSignedUrl(s3PublicClient, command, { expiresIn: expiresInSeconds });
}

export async function uploadBufferToS3(
  bucket: string,
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  await s3InternalClient.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

export async function deleteObjectFromS3(bucket: string, key: string): Promise<void> {
  await s3InternalClient.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: key,
    }),
  );
}

export function getPublicIconUrl(bucket: string, key: string): string {
  if (publicEndpoint) {
    return `${publicEndpoint.replace(/\/$/, '')}/${bucket}/${key}`;
  }
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
}

export async function checkS3Health(bucket = DOCUMENTS_BUCKET): Promise<boolean> {
  try {
    await s3InternalClient.send(new HeadBucketCommand({ Bucket: bucket }));
    return true;
  } catch {
    return false;
  }
}
