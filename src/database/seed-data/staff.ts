import type { Technician } from "../../contracts/domain";

export const technicians: Technician[] = [
  { id: "t_jordan", name: "Jordan Lee", locationId: "dl_austin_s", skills: ["cal", "aht", "cvemp", "ovemp", "tymp", "oae"] },
  { id: "t_sam", name: "Sam Rivera", locationId: "dl_austin_s", skills: ["cal", "ctsib", "tymp", "oae", "abr", "ecochg"] },
  { id: "t_mei", name: "Mei Chen", locationId: "dl_austin_s", skills: ["cal", "aht", "cvemp", "ovemp", "ctsib", "tymp", "oae", "abr", "ecochg"] },
  { id: "t_luis", name: "Luis Ortega", locationId: "dl_austin_s", skills: ["cal", "aht", "ctsib"] },
  { id: "t_grace", name: "Grace Kim", locationId: "dl_austin_s", skills: ["tymp", "oae", "abr", "cvemp"] },
  { id: "t_nora", name: "Nora Haddad", locationId: "dl_austin_n", skills: ["cal", "aht", "cvemp", "ovemp"] },
  { id: "t_owen", name: "Owen Price", locationId: "dl_austin_n", skills: ["cal", "ctsib", "tymp", "oae"] },
  { id: "t_ivy", name: "Ivy Thompson", locationId: "dl_austin_n", skills: ["cal", "aht", "ctsib", "ecochg"] },
  { id: "t_marco", name: "Marco Silva", locationId: "dl_houston", skills: ["cal", "aht", "tymp", "oae"] },
  { id: "t_dana", name: "Dana Brooks", locationId: "dl_houston", skills: ["cal", "aht", "cvemp", "ovemp", "ctsib"] },
  { id: "t_reza", name: "Reza Karimi", locationId: "dl_dallas", skills: ["cal", "aht", "cvemp"] },
  { id: "t_tara", name: "Tara Wells", locationId: "dl_okc", skills: ["cal", "aht", "ctsib"] },
];

/** Date-specific overrides: technician marked unavailable for the day. */
export const technicianLeave = [
  { technicianId: "t_grace", date: "2026-12-18", reason: "Annual leave" },
  { technicianId: "t_luis", date: "2026-12-21", reason: "Training day" },
];
