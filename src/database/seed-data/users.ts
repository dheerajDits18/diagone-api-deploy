import type { AppUser, ModulePermission, RoleMatrix, UserGroup } from "../../contracts/domain";

const u = (
  id: string,
  first: string,
  last: string,
  role: AppUser["role"],
  title: string,
  groupIds: string[],
  city: string,
  locationIds: string[],
  status: AppUser["status"] = "active",
  technicianId?: string,
): AppUser => ({
  id,
  firstName: first,
  lastName: last,
  email: `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, "") + "@diagone.example",
  phone: `(512) 555-${(1000 + id.length * 97 + first.length * 13).toString().slice(-4)}`,
  officePhone: "(512) 555-0140",
  officeExt: String(100 + first.length * 7),
  role,
  title,
  groupIds,
  state: city === "Oklahoma City" ? "OK" : "TX",
  city,
  locationIds,
  primaryLocationId: locationIds[0],
  status,
  technicianId,
});

export const seedUsers: AppUser[] = [
  u("us_priya", "Priya", "Natarajan", "Admin", "Operations lead", ["gr_central"], "Austin", ["dl_austin_s", "dl_austin_n"]),
  u("us_marcus", "Marcus", "Webb", "Operator", "Scheduling coordinator", ["gr_central"], "Austin", ["dl_austin_s"]),
  u("us_helena", "Helena", "Ruiz", "Operator", "Insurance specialist", ["gr_central", "gr_gulf"], "Houston", ["dl_houston"]),
  u("us_jordan", "Jordan", "Lee", "Technician", "Practice user", ["gr_techs"], "Austin", ["dl_austin_s"], "active", "t_jordan"),
  u("us_sam", "Sam", "Rivera", "Technician", "Practice user", ["gr_techs"], "Austin", ["dl_austin_s"], "active", "t_sam"),
  u("us_mei", "Mei", "Chen", "Leader", "Lead technician", ["gr_techs"], "Austin", ["dl_austin_s", "dl_austin_n"], "active", "t_mei"),
  u("us_luis", "Luis", "Ortega", "Technician", "Practice user", ["gr_techs"], "Austin", ["dl_austin_s"], "active", "t_luis"),
  u("us_grace", "Grace", "Kim", "Technician", "Practice user", ["gr_techs"], "Austin", ["dl_austin_s"], "inactive", "t_grace"),
  u("us_nora", "Nora", "Haddad", "Technician", "Practice user", ["gr_techs"], "Austin", ["dl_austin_n"], "active", "t_nora"),
  u("us_marco", "Marco", "Silva", "Technician", "Practice user", ["gr_gulf"], "Houston", ["dl_houston"], "active", "t_marco"),
  u("us_dana", "Dana", "Brooks", "Technician", "Practice user", ["gr_gulf"], "Houston", ["dl_houston"], "active", "t_dana"),
  u("us_reza", "Reza", "Karimi", "Technician", "Practice user", ["gr_north"], "Dallas", ["dl_dallas"], "active", "t_reza"),
  u("us_tara", "Tara", "Wells", "Technician", "Practice user", ["gr_north"], "Oklahoma City", ["dl_okc"], "active", "t_tara"),
  u("us_patel", "Maya", "Patel", "Doctor", "Otolaryngologist", ["gr_central"], "Austin", ["dl_austin_s"]),
  u("us_okafor", "Daniel", "Okafor", "Doctor", "Otolaryngologist", ["gr_central"], "Austin", ["dl_austin_s"], "inactive"),
];

export const seedGroups: UserGroup[] = [
  {
    id: "gr_central",
    name: "Central Texas Operations",
    permissions: [
      { category: "Region", type: "include", options: ["Central Texas"] },
      { category: "State", type: "include", options: ["Texas"] },
      { category: "Practice", type: "all", options: [] },
      { category: "Location", type: "include", options: ["Diagone Austin South", "Diagone Austin North"] },
    ],
  },
  {
    id: "gr_techs",
    name: "Austin Technicians",
    permissions: [
      { category: "Region", type: "include", options: ["Central Texas"] },
      { category: "State", type: "include", options: ["Texas"] },
      { category: "Practice", type: "include", options: ["Lakeside ENT", "Hill Country Ear & Balance", "Capital Neurology Associates"] },
      { category: "Location", type: "include", options: ["Diagone Austin South", "Diagone Austin North"] },
    ],
  },
  {
    id: "gr_gulf",
    name: "Gulf Coast Team",
    permissions: [
      { category: "Region", type: "include", options: ["Gulf Coast"] },
      { category: "State", type: "include", options: ["Texas"] },
      { category: "Practice", type: "all", options: [] },
      { category: "Location", type: "include", options: ["Diagone Houston Galleria"] },
    ],
  },
  {
    id: "gr_north",
    name: "North Region",
    permissions: [
      { category: "Region", type: "include", options: ["North Texas", "Oklahoma"] },
      { category: "State", type: "exclude", options: ["Louisiana"] },
      { category: "Practice", type: "all", options: [] },
      { category: "Location", type: "include", options: ["Diagone Dallas Uptown", "Diagone Oklahoma City"] },
    ],
  },
];

const crud = (c: boolean, r: boolean, u: boolean, d: boolean) => ({ create: c, read: r, update: u, delete: d });
const schedule = (open: [boolean, boolean, boolean, boolean], scheduled: [boolean, boolean, boolean, boolean], enabled = true): ModulePermission => ({
  module: "Schedule",
  enabled,
  crud: crud(true, true, true, true),
  children: [
    { module: "Open slots", enabled: true, crud: crud(...open) },
    { module: "Scheduled slots", enabled: true, crud: crud(...scheduled) },
  ],
});

/** Module access per role. Edited on Users > Roles. */
export const seedRoleMatrix: RoleMatrix = {
  Admin: [
    { module: "Practice", enabled: true, crud: crud(true, true, true, true) },
    { module: "User", enabled: true, crud: crud(true, true, true, true) },
    { module: "Order", enabled: true, crud: crud(true, true, true, true) },
    schedule([true, true, true, true], [true, true, true, true]),
  ],
  Staff: [
    { module: "Practice", enabled: true, crud: crud(false, true, false, false) },
    { module: "User", enabled: false, crud: crud(false, false, false, false) },
    { module: "Order", enabled: true, crud: crud(true, true, true, false) },
    schedule([false, true, true, false], [true, true, true, false]),
  ],
  Technician: [
    { module: "Practice", enabled: false, crud: crud(false, false, false, false) },
    { module: "User", enabled: false, crud: crud(false, false, false, false) },
    { module: "Order", enabled: true, crud: crud(false, true, true, false) },
    schedule([false, true, false, false], [false, true, false, false]),
  ],
  Doctor: [
    { module: "Practice", enabled: false, crud: crud(false, false, false, false) },
    { module: "User", enabled: false, crud: crud(false, false, false, false) },
    { module: "Order", enabled: true, crud: crud(true, true, true, false) },
    schedule([false, false, false, false], [false, true, false, false], false),
  ],
  "Practice Admin": [
    { module: "Office", enabled: true, crud: crud(true, true, true, true) },
    { module: "Order", enabled: true, crud: crud(true, true, true, true) },
    schedule([false, true, false, false], [true, true, true, true], false),
  ],
  "Practice Staff": [
    { module: "Office", enabled: true, crud: crud(false, true, false, false) },
    { module: "Order", enabled: true, crud: crud(true, true, true, false) },
    schedule([false, true, false, false], [true, true, false, false], false),
  ],
};
