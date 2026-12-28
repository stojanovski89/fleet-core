export type UserRole = 'super_admin' | 'fleet_manager' | 'compliance_officer' | 'driver';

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

export interface CustomFieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'select';
  required?: boolean;
  options?: string[];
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
  email: string;
  fullName: string;
  role: UserRole;
  deviceId?: string;
  offlineAllowed?: boolean;
  iss?: string;
}

export interface MobileSyncPayload {
  serverTime: string;
  organization: {
    id: string;
    name: string;
    slug?: string;
    primaryColor: string;
    accentColor: string;
    logoUrl?: string | null;
    enablePermitBook?: boolean;
    enableTripsBol?: boolean;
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
  primaryColor: string;
  accentColor: string;
  s3Prefix: string;
  s3QuotaGb: number;
  s3UsedBytes: number;
  serviceTier: 'shared' | 'dedicated';
  memoryLimitMb: number;
  cpuLimitMillicores: number;
  enablePermitBook: boolean;
  enableTripsBol: boolean;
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
  notes?: string | null;
  completedAt?: string | null;
  updatedAt: string;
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
