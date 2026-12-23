// SPDX-License-Identifier: Apache-2.0

/**
 * AWS identifiers for archive keys held in AWS KMS
 * (internal design notes, "AWS KMS keys").
 *
 * One region list for Management's ARN checks, the dashboard's vault frame
 * and the frame's Content-Security-Policy, so the three can't disagree.
 * Commercial partition only (`aws`): the vault frame calls the commercial
 * `kms.<region>.amazonaws.com` endpoints, and BYOK's `cmkArn` check refuses
 * `aws-cn` and `aws-us-gov` the same way
 * (`services/byok/onboarding-service.ts`).
 */

/**
 * Every commercial AWS region (partition `aws`), as of 2026-12. A region AWS
 * adds later is refused until it is added here; the format's opener checks
 * only an ARN's shape, so a record sealed to a key in it still opens.
 */
export const AWS_COMMERCIAL_REGIONS = [
  'af-south-1',
  'ap-east-1',
  'ap-east-2',
  'ap-northeast-1',
  'ap-northeast-2',
  'ap-northeast-3',
  'ap-south-1',
  'ap-south-2',
  'ap-southeast-1',
  'ap-southeast-2',
  'ap-southeast-3',
  'ap-southeast-4',
  'ap-southeast-5',
  'ap-southeast-6',
  'ap-southeast-7',
  'ca-central-1',
  'ca-west-1',
  'eu-central-1',
  'eu-central-2',
  'eu-north-1',
  'eu-south-1',
  'eu-south-2',
  'eu-west-1',
  'eu-west-2',
  'eu-west-3',
  'il-central-1',
  'me-central-1',
  'me-south-1',
  'mx-central-1',
  'sa-east-1',
  'us-east-1',
  'us-east-2',
  'us-west-1',
  'us-west-2',
] as const;

export type AwsCommercialRegion = (typeof AWS_COMMERCIAL_REGIONS)[number];

export function isAwsCommercialRegion(
  region: string,
): region is AwsCommercialRegion {
  return (AWS_COMMERCIAL_REGIONS as readonly string[]).includes(region);
}

/** The KMS endpoint origin of a region, for API calls and a CSP. */
export function kmsEndpointOrigin(region: AwsCommercialRegion): string {
  return `https://kms.${region}.amazonaws.com`;
}

/**
 * The commercial region shape BYOK's `cmkArn` check uses, with the `us-gov-`
 * and `cn-` shapes excluded.
 */
const REGION_SHAPE = '(?!us-gov-)(?!cn-)[a-z]{2}-[a-z]+-\\d+';
/**
 * A KMS key id as KMS writes it in an ARN and in every response's `KeyId`: a
 * lowercase UUID, or a multi-Region key's `mrk-` and 32 lowercase hex. The
 * opener compares ARNs byte for byte with the trusted entry and the KMS
 * response, so only this one spelling is accepted.
 */
const KEY_ID_SHAPE =
  '(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|mrk-[0-9a-f]{32})';
const KMS_KEY_ARN = new RegExp(
  `^arn:aws:kms:(${REGION_SHAPE}):(\\d{12}):key/(${KEY_ID_SHAPE})$`,
);

export interface KmsKeyArn {
  arn: string;
  region: AwsCommercialRegion;
  accountId: string;
  keyId: string;
}

/**
 * A full KMS key ARN in a listed commercial region, or null: no alias
 * (`alias/...`), no bare key id, no other partition, no other service.
 */
export function parseKmsKeyArn(arn: string): KmsKeyArn | null {
  const m = KMS_KEY_ARN.exec(arn);
  if (!m || !isAwsCommercialRegion(m[1])) return null;
  return { arn, region: m[1], accountId: m[2], keyId: m[3] };
}

/**
 * True when `arn` has a full KMS key ARN's shape in a commercial-looking
 * region, listed or not. The format's opener uses this, so an opener older
 * than a new region still opens a record sealed to a key there; registering
 * and sealing use `parseKmsKeyArn`.
 */
export function isKmsKeyArnShape(arn: string): boolean {
  return KMS_KEY_ARN.test(arn);
}

const ROLE_NAME = '[\\w+=,.@-]{1,64}';
const IAM_ROLE_ARN = new RegExp(
  `^arn:aws:iam::(\\d{12}):role/((?:[\\w+=,.@-]+/)*)(${ROLE_NAME})$`,
);

export interface IamRoleArn {
  arn: string;
  accountId: string;
  /** `/` or `/a/b/`, as IAM writes a role's path. */
  path: string;
  roleName: string;
}

/** A full IAM role ARN in the commercial partition, or null. */
export function parseIamRoleArn(arn: string): IamRoleArn | null {
  const m = IAM_ROLE_ARN.exec(arn);
  if (!m || arn.length > 2048) return null;
  const path = `/${m[2]}`;
  if (path.length > 512) return null;
  return { arn, accountId: m[1], path, roleName: m[3] };
}

const ASSUMED_ROLE_ARN = new RegExp(
  `^arn:aws:sts::(\\d{12}):assumed-role/(${ROLE_NAME})/([\\w+=,.@-]{2,64})$`,
);

export interface StsAssumedRoleArn {
  arn: string;
  accountId: string;
  roleName: string;
  sessionName: string;
}

/**
 * The `AssumedRoleUser.Arn` that `aws sts assume-role` prints, or null. It
 * names the role without its path, so compare `accountId` and `roleName`
 * with the role's ARN.
 */
export function parseStsAssumedRoleArn(arn: string): StsAssumedRoleArn | null {
  const m = ASSUMED_ROLE_ARN.exec(arn);
  if (!m) return null;
  return { arn, accountId: m[1], roleName: m[2], sessionName: m[3] };
}

/**
 * True when assumed-role credentials are for `role`: same account, same role
 * name. (An assumed-role ARN carries no path; role names are unique in an
 * account whatever their path.)
 */
export function isAssumedRoleOf(
  assumed: StsAssumedRoleArn,
  role: IamRoleArn,
): boolean {
  return (
    assumed.accountId === role.accountId && assumed.roleName === role.roleName
  );
}

/**
 * KMS answers a Decrypt with the key ARN it used (`KeyId`). An unwrapper
 * checks it is exactly the ARN it asked for before returning any plaintext.
 */
export function kmsResponseKeyIdMatches(
  requestedKeyArn: string,
  responseKeyId: unknown,
): boolean {
  return typeof responseKeyId === 'string' && responseKeyId === requestedKeyArn;
}
