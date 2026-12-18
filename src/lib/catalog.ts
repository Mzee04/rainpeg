export const ROLES = [
  {
    id: "rider",
    name: "Delivery Rider Shift (4h)",
    hours: 4,
    detail: "Last-mile drops on a bike or keke.",
  },
  {
    id: "vendor",
    name: "Market Stall Morning (6h)",
    hours: 6,
    detail: "An open-air stall through the morning rush.",
  },
  {
    id: "event",
    name: "Outdoor Event Ticket",
    hours: 5,
    detail: "A five-hour outdoor ticket window.",
  },
] as const;

export type RoleId = (typeof ROLES)[number]["id"];

export const CITIES = [
  { id: "lagos", name: "Lagos", country: "Nigeria", latitude: 6.5244, longitude: 3.3792 },
  { id: "abuja", name: "Abuja", country: "Nigeria", latitude: 9.0765, longitude: 7.3986 },
  { id: "nairobi", name: "Nairobi", country: "Kenya", latitude: -1.2921, longitude: 36.8219 },
  { id: "jakarta", name: "Jakarta", country: "Indonesia", latitude: -6.2088, longitude: 106.8456 },
  { id: "london", name: "London", country: "United Kingdom", latitude: 51.5074, longitude: -0.1278 },
  { id: "sao-paulo", name: "São Paulo", country: "Brazil", latitude: -23.5505, longitude: -46.6333 },
] as const;

export type CityId = (typeof CITIES)[number]["id"];

export const THRESHOLDS = [1, 2, 5] as const;
export const STAKES = [25, 50, 100] as const;
export const PAYOUT_MULTIPLE = 8;
export const STORM_MM_HR = 6.4;
export const DRY_MM_HR = 0;

export function roleById(id: string) {
  return ROLES.find((role) => role.id === id) ?? null;
}

export function cityById(id: string) {
  return CITIES.find((city) => city.id === id) ?? null;
}
