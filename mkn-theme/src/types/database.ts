export type OrderStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';

export interface Profile {
  id: string;
  full_name: string;
  phone?: string;
  email?: string;
  business_name?: string;
  provider?: string;
  created_at: string;
}

export interface Order {
  id: string;
  user_id: string;
  store_name: string;
  maps_url: string;
  notes?: string;
  status: OrderStatus;
  created_at: string;
  user_name?: string;
}

export interface Message {
  id: string;
  order_id: string;
  sender_id: string;
  sender_name?: string;
  content: string;
  created_at: string;
}

export interface ContactMessage {
  id: string;
  name: string;
  email: string;
  message: string;
  created_at: string;
}

export interface ServiceItem {
  id: string;
  title: string;
  shortDesc: string;
  fullDesc: string;
  features: string[];
  iconName: 'MapPin' | 'Search' | 'Star' | 'BarChart3' | 'TrendingUp';
  badge?: string;
}

// Admin Types
export type ClientType = 'hotel' | 'salon' | 'restaurant' | 'cafe' | 'other' | 'commerce';

export interface SocialLinks {
  instagram?: string;
  snapchat?: string;
  tiktok?: string;
  x?: string;
  twitter?: string;
  whatsapp?: string;
  facebook?: string;
  youtube?: string;
  telegram?: string;
  linkedin?: string;
  pinterest?: string;
  website?: string;
  phone?: string;
  map?: string;
}

export interface ClientRecord {
  slug: string;
  name: string;
  tagline: string;
  subtitle: string;
  type: ClientType;
  featuredActivity?: string;
  enabledActivities?: string[];
  phone: string;
  whatsapp: string;
  email?: string;
  location: string;
  rating: string;
  reviewsCount: string;
  heroImage: string;
  /** Brand mark from `config_data.brand.logo` (data URL or https). */
  logo?: string;
  /** Official commercial-registration trade name shown in the public footer. */
  commercialRegistryName?: string;
  /** Official commercial-registration number (س.ت) shown in the public footer. */
  commercialRegistryNumber?: string;
  demoNotice: string;
  adminEmail: string;
  /** Write-only: accepted when creating a client, never returned by the API. */
  adminPassword?: string;
  theme: string; // OccasionId or custom-*
  customThemes?: { id: string; name: string; accentColor: string; badgeBg?: string; bgGradient?: string }[];
  couponCode?: string;
  discountText?: string;
  promoTitle?: string;
  discountEnabled?: boolean;
  socialLinks?: SocialLinks;
  active: boolean;
  createdAt: string;
  claimStatus?: "unclaimed" | "pending" | "claimed";
  locationConfig?: TenantLocationConfig;
}

export type LocationMode = "single" | "multiple" | "coverage";

export interface TenantBranch {
  id: string;
  name: string;
  city: string;
  district?: string;
  address?: string;
  googleMapsUrl?: string;
  latitude?: number;
  longitude?: number;
  lat?: number;
  lng?: number;
  placeId?: string;
  phone?: string;
  whatsapp?: string;
  workingHours?: string;
  isOpen?: boolean;
  isMain?: boolean;
}

export interface TenantLocationConfig {
  mode: LocationMode;
  primaryLocation: {
    name?: string;
    city: string;
    district?: string;
    address?: string;
    googleMapsUrl?: string;
    latitude?: number;
    longitude?: number;
    lat?: number;
    lng?: number;
    placeId?: string;
    workingHours?: string;
    isOpen?: boolean;
  };
  branches: TenantBranch[];
  coverageRegions: string[];
  coverageNote?: string;
}

/** Fields a public storefront may expose. No admin emails or credentials. */
export type StorefrontClient = Pick<
  ClientRecord,
  | "slug"
  | "name"
  | "tagline"
  | "subtitle"
  | "type"
  | "phone"
  | "whatsapp"
  | "location"
  | "rating"
  | "reviewsCount"
  | "heroImage"
  | "logo"
  | "commercialRegistryName"
  | "commercialRegistryNumber"
  | "demoNotice"
  | "theme"
  | "couponCode"
  | "discountText"
  | "promoTitle"
  | "discountEnabled"
  | "socialLinks"
  | "claimStatus"
  | "locationConfig"
>;

export type StorefrontKind = "hotel" | "salon" | "commerce" | "generic";

export interface StorefrontCatalogService {
  id: string;
  activityId: string;
  name: string;
  badge: string;
  price: string;
  features: string[];
  description: string;
  image: string;
  popular?: boolean;
  duration: string;
  category?: string;
}

export interface StorefrontCatalogActivity {
  id: string;
  title: string;
  shortTitle: string;
  icon: string;
  tagline: string;
}

export interface StorefrontCatalog {
  kind: StorefrontKind;
  featuredActivity: string;
  activities: StorefrontCatalogActivity[];
  services: StorefrontCatalogService[];
}
