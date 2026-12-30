export type AppModuleKey = 'permit_vault' | 'drop_bridge';

export type EntitlementStatus = 'inactive' | 'trial' | 'active' | 'suspended';

export type UserRole =
  | 'super_admin'
  | 'tenant_admin'
  | 'fleet_manager'
  | 'compliance_officer'
  | 'dispatcher'
  | 'accountant'
  | 'driver';

export type PlatformAdminRole = 'platform_owner' | 'sre_operator' | 'security_auditor';

export type VehicleType = 'tractor' | 'trailer' | 'straight_truck' | 'van';
export type VehicleStatus = 'active' | 'maintenance' | 'inactive' | 'decommissioned';

export type ServiceCategory =
  | 'permits'
  | 'insurance'
  | 'registration'
  | 'safety'
  | 'eld_dot'
  | 'custom';

export type AlertSeverity = 'info' | 'warning' | 'critical' | 'expired';
export type AlertChannel = 'in_app' | 'email' | 'sms' | 'push';

export type AccountingStatus =
  | 'pending_docs'
  | 'pending_review'
  | 'verified'
  | 'ready_to_bill'
  | 'settled'
  | 'disputed';

export type BolReviewStatus = 'pending' | 'approved' | 'rejected';

export interface CustomFieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'select';
  required?: boolean;
  options?: string[];
}

export interface TenantDomainDTO {
  id: string;
  orgId: string;
  domain: string;
  isPrimary: boolean;
  verificationToken: string;
  verifiedAt?: string | null;
  tlsStatus: 'pending' | 'active' | 'failed';
  ssoEnforced: boolean;
}

export interface TenantEntitlementDTO {
  id: string;
  orgId: string;
  appKey: AppModuleKey;
  status: EntitlementStatus;
  planTier: string;
  deploymentMode: 'dedicated_container' | 'shared';
  containerStackName?: string | null;
  serviceEndpoints: Record<string, string>;
  limits: Record<string, unknown>;
  activatedBy: string;
  activatedAt?: string | null;
  updatedAt: string;
}

export interface ServiceModuleDTO {
  id: string;
  orgId: string;
  slug: string;
  name: string;
  description?: string | null;
  category: ServiceCategory;
  iconKey: string;
  customIconUrl?: string | null;
  colorHex: string;
  sortOrder: number;
  isRequired: boolean;
  hasExpiration: boolean;
  reminderLeadDays: number[];
  enabledInMobile: boolean;
  scope: 'vehicle' | 'fleet' | 'both';
  metadataSchema: CustomFieldDef[];
  updatedAt: string;
}

export interface VehicleDTO {
  id: string;
  orgId: string;
  unitNumber: string;
  vin?: string | null;
  plateNumber?: string | null;
  plateState?: string | null;
  vehicleType: VehicleType;
  make?: string | null;
  model?: string | null;
  modelYear?: number | null;
  terminal?: string | null;
  status: VehicleStatus;
  assignedDriverEmail?: string | null;
  documentCount?: number;
  expiringSoonCount?: number;
  expiredCount?: number;
  updatedAt: string;
}

export interface DocumentDTO {
  id: string;
  orgId: string;
  vehicleId?: string | null;
  unitNumber?: string | null;
  serviceModuleId: string;
  serviceModuleName?: string;
  serviceModuleColor?: string;
  serviceModuleIconKey?: string;
  title: string;
  documentNumber?: string | null;
  issuingAuthority?: string | null;
  issuedDate?: string | null;
  expirationDate?: string | null;
  daysUntilExpiry?: number | null;
  expiryStatus?: 'valid' | 'expiring_soon' | 'critical' | 'expired' | 'no_expiry';
  paperRequired?: boolean;
  paperRequirementReason?: string | null;
  documentSignature?: string | null;
  regulatoryCategory?: string | null;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Checksum: string;
  version: number;
  customMetadata: Record<string, unknown>;
  downloadUrl?: string;
  updatedAt: string;
}

export interface ReminderAlertDTO {
  id: string;
  documentId: string;
  vehicleId?: string | null;
  unitNumber?: string | null;
  serviceModuleName?: string | null;
  milestoneDays: number;
  daysUntilExpiry: number;
  severity: AlertSeverity;
  title: string;
  message: string;
  channel: AlertChannel;
  status: 'sent' | 'failed' | 'acknowledged';
  sentAt: string;
  acknowledgedAt?: string | null;
}

export interface AuthTokenPayload {
  sub: string;
  orgId: string;
  orgSlug: string;
  domain: string;
  email: string;
  fullName: string;
  role: UserRole;
  entitlements: AppModuleKey[];
  entitlementVersion: number;
  mfaVerified?: boolean;
  deviceId?: string;
  offlineAllowed?: boolean;
  tokenType: 'tenant';
  iss?: string;
}

export interface PlatformAdminPayload {
  sub: string;
  email: string;
  fullName: string;
  role: PlatformAdminRole;
  mfaVerified: boolean;
  tokenType: 'platform';
  iss?: string;
}

export interface GatewayContextPayload {
  sub: string;
  orgId: string;
  orgSlug: string;
  domain: string;
  email: string;
  fullName: string;
  role: UserRole;
  entitlements: AppModuleKey[];
  requestId: string;
  iat: number;
}

export interface MobileSyncPayload {
  serverTime: string;
  organization: {
    id: string;
    name: string;
    slug?: string;
    portalDomain?: string | null;
    primaryColor: string;
    accentColor: string;
    logoUrl?: string | null;
    entitlements: AppModuleKey[];
    enablePermitVault: boolean;
    enableDropBridge: boolean;
    geofenceRadiusMiles?: number;
    geofenceDwellMinutes?: number;
    geofenceCheckoutDebounceMinutes?: number;
    geofenceBatteryMode?: 'balanced' | 'low_power' | 'high_accuracy';
  };
  modules: ServiceModuleDTO[];
  vehicles: VehicleDTO[];
  documents: DocumentDTO[];
}

export type PayModel = 'per_mile' | 'percent_of_load' | 'flat';

export type TripStatus =
  | 'planned'
  | 'assigned'
  | 'en_route_pickup'
  | 'at_pickup'
  | 'in_transit'
  | 'at_delivery'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export interface TenantDTO {
  id: string;
  name: string;
  slug: string;
  portalDomain?: string | null;
  containerProject?: string | null;
  containerNetwork?: string | null;
  status?: string;
  entitlementVersion?: number;
  primaryColor: string;
  accentColor: string;
  s3Prefix: string;
  s3QuotaGb: number;
  s3UsedBytes: number;
  serviceTier: 'shared' | 'dedicated';
  memoryLimitMb: number;
  cpuLimitMillicores: number;
  enablePermitVault: boolean;
  enableDropBridge: boolean;
  entitlements?: TenantEntitlementDTO[];
  domains?: TenantDomainDTO[];
  geofenceRadiusMiles: number;
  geofenceDwellMinutes: number;
  geofenceCheckoutDebounceMinutes: number;
  geofenceBatteryMode: 'balanced' | 'low_power' | 'high_accuracy';
  vehicleCount?: number;
  tripCount?: number;
  documentCount?: number;
}

export interface TripDTO {
  id: string;
  orgId: string;
  loadNumber: string;
  referenceNumber?: string | null;
  customerName?: string | null;
  status: TripStatus;
  accountingStatus: AccountingStatus;
  accountingReviewedBy?: string | null;
  accountingReviewedAt?: string | null;
  accountingNotes?: string | null;
  vehicleId?: string | null;
  unitNumber?: string | null;
  driverEmail?: string | null;
  driverName?: string | null;
  pickupName: string;
  pickupAddress: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  pickupScheduledAt?: string | null;
  deliveryName: string;
  deliveryAddress: string;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  deliveryScheduledAt?: string | null;
  routeMiles: number;
  bonusMiles: number;
  bonusReason?: string | null;
  payModel: PayModel;
  ratePerMile: number;
  loadRevenue: number;
  driverPercent: number;
  flatRate: number;
  accessorialPay: number;
  totalDriverPay: number;
  pickupCheckinAt?: string | null;
  pickupCheckoutAt?: string | null;
  pickupCheckinSource?: string | null;
  deliveryCheckinAt?: string | null;
  deliveryCheckoutAt?: string | null;
  deliveryCheckinSource?: string | null;
  detentionMinutes: number;
  bolCount?: number;
  approvedBolCount?: number;
  notes?: string | null;
  completedAt?: string | null;
  updatedAt: string;
}

export interface ComplianceGateResult {
  unitNumber: string;
  checked: boolean;
  readyToDispatch: boolean;
  expiredDocs: { title: string; moduleName: string; expirationDate: string }[];
  missingRequiredModules: { name: string; slug: string }[];
  paperRequiredDocs: { title: string; reason: string }[];
}

export function calculateDriverPay(input: {
  payModel: PayModel;
  routeMiles: number;
  bonusMiles: number;
  ratePerMile: number;
  loadRevenue: number;
  driverPercent: number;
  flatRate: number;
  accessorialPay: number;
}): number {
  let base = 0;
  if (input.payModel === 'per_mile') {
    base = (input.routeMiles + input.bonusMiles) * input.ratePerMile;
  } else if (input.payModel === 'percent_of_load') {
    base = (input.loadRevenue * input.driverPercent) / 100;
  } else {
    base = input.flatRate;
  }
  return Math.round((base + input.accessorialPay) * 100) / 100;
}

export const BUILTIN_ICON_KEYS = [
  'shield-check',
  'file-badge',
  'id-card',
  'truck',
  'clipboard-check',
  'fuel',
  'scale',
  'map-pin',
  'file-text',
  'alert-triangle',
  'wrench',
  'globe',
  'radio',
  'receipt',
  'lock',
  'thermometer',
  'leaf',
  'flame',
  'award',
  'folder-open',
] as const;

export type BuiltinIconKey = (typeof BUILTIN_ICON_KEYS)[number];

export function computeDaysUntilExpiry(expirationDate?: string | null): number | null {
  if (!expirationDate) return null;
  const target = new Date(expirationDate + (expirationDate.length === 10 ? 'T00:00:00Z' : ''));
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const utcToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const utcTarget = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  return Math.round((utcTarget - utcToday) / (1000 * 60 * 60 * 24));
}

export function computeExpiryStatus(
  days: number | null,
): 'valid' | 'expiring_soon' | 'critical' | 'expired' | 'no_expiry' {
  if (days === null) return 'no_expiry';
  if (days < 0) return 'expired';
  if (days <= 7) return 'critical';
  if (days <= 30) return 'expiring_soon';
  return 'valid';
}
