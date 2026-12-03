// Section headings shown on the Staff page, in display order.
// A person is listed under the FIRST entry of their `groups` array
// (e.g. ['offices', 'cbea'] -> listed under "Offices & Administration").
export const STAFF_SECTIONS = [
  { id: 'offices', title: 'Offices & Administration' },
  { id: 'cbm', title: 'College of Business and Management' },
  { id: 'ics', title: 'Institute of Computer Studies' },
  { id: 'cas', title: 'College of Arts and Sciences' },
  { id: 'ced', title: 'College of Education' },
];

// Source: "RTU-Pasig_Offices_and_Staffs.pdf"
// Each person appears ONCE. `groups[0]` decides the section they are listed under;
// any extra entries just record their other roles.
let nextId = 0;
const person = (name, position, office, groups) => ({
  id: ++nextId,
  name,
  position,
  office,
  groups,
});

const O = 'offices';
const CBM = 'cbm';
const ICS = 'ics';
const CAS = 'cas';

// ---------- Offices & administration ----------
const offices = [
  person('Dr. Corazon D. Austria', 'Chancellor', 'Office of the Chancellor', [O, CBM]),
  person('Instr. John Rey Dormentes', 'Head', 'Disaster Risk Reduction Management Office', [O, CBM]),

  // Vice Chancellor for Finance and Administration
  person('Dr. Eugenia G. Samarista', 'Vice Chancellor for Finance and Administration', 'Office of the Vice Chancellor for Finance and Administration', [O, CBM]),
  person('Dr. Francis B. Banaag, CMP', 'Head', 'Human Resource Management Unit', [O, CBM]),
  person('Instr. Susan O. Vargas', 'Head', 'Records Management Section', [O]),
  person('Instr. Elizabeth G. Buraga, MA', 'Head', 'Employee Relations and Engagement Unit', [O]),
  person('Instr. Emerson B. Juales', 'Head', 'General Services Unit', [O, CBM]),

  // Vice Chancellor for Research, Innovation, and Extension Services
  person('Assoc. Prof. Jason A. Romero', 'Vice Chancellor for Research, Innovation, and Extension Services', 'Office of the Vice Chancellor for Research, Innovation, and Extension Services', [O]),

  // Vice Chancellor for Planning, Quality Assurance, and Strategic Initiatives
  person('Assoc. Prof. Niño P. Maliban', 'Vice Chancellor for Planning, Quality Assurance, and Strategic Initiatives', 'Office of the Vice Chancellor for Planning, Quality Assurance, and Strategic Initiatives', [O]),
  person('Instr. Fae B. Illut', 'Head', 'Management Information System Unit', [O]),
  person('Instr. Errol F. Diestro', 'Head', 'Data Protection Unit', [O, CBM]),

  // Vice Chancellor for Academics and Students Affairs
  person('Dr. Kristoffer M. Morada', 'Vice Chancellor for Academics and Students Affairs', 'Office of the Vice Chancellor for Academics and Students Affairs', [O]),
  person('Dr. Maria Teresa R. Beloy', 'Head', 'Office of Student and Alumni Affairs Services', [O]),
  person('Instr. Zandra L. Brinas', 'Head', 'Students and Alumni Affairs Services Unit', [O, CBM]),
  person('Instr. Jake Jason M. Queddeng', 'Head', 'Counseling and Assessment Services Unit', [O]),
  person('Mary Prescious Glenne O. Bonifacio', 'Psychometrician / Guidance Staff', 'Counseling and Assessment Services Unit', [O]),
  person('Rohayna D. Hassan', 'Psychometrician / Guidance Staff', 'Counseling and Assessment Services Unit', [O]),
  person('Mr. James Patrick B. Almocera', 'Head', 'Scholarship and Financial Assistance Unit', [O]),
  person('Asst. Prof. Julian B. Santos Jr.', 'Head', 'Cultural Affairs Unit', [O]),
  person('Ms. Ruth Ann V. Fernandez', 'Head', 'Library Management and Services Unit', [O]),

  // Health Services Unit
  person('Lusieto B. Oporto, M.D.', 'Head, University Physician', 'Health Services Unit', [O]),
  person('Maria Bituin Asperilla, DMD', 'University Dentist', 'Health Services Unit', [O]),
  person('Angelie Anne C. Dalisay, RN', 'Head Nurse', 'Health Services Unit', [O]),
  person('Tommy Ryan A. Morales, RN', 'University Nurse', 'Health Services Unit', [O]),
  person('Reinaline A. Morilla, RN', 'University Nurse', 'Health Services Unit', [O]),

  // Cooperative Education Unit
  person('Instr. Edgardo T. Del Rosario Jr.', 'Head', 'Cooperative Education Unit', [O]),
  person('Dr. Agnes F. Montalbo', 'COE Pasig Branch Coordinator', 'Cooperative Education Unit', [O]),
  person('Asst. Prof. Aivie May R. Morada', 'COE Pasig Branch Coordinator', 'Cooperative Education Unit', [O]),
  person('Instr. Chona A. Escote', 'COE Pasig Branch Coordinator', 'Cooperative Education Unit', [O]),
  person('Instr. Krisia T. Oledan', 'COE Pasig Branch Coordinator', 'Cooperative Education Unit', [O, CBM]),

  person('Instr. Mercy L. Alejandrino', 'Head', 'Auxiliary Services Unit', [O]),
  person('Assoc. Prof. Joven F. Andrada', 'Head', 'National Service Training Program Office', [O]),
];

// ---------- College of Business and Management (CBM) ----------
const COLLEGE = 'College of Business and Management';
const HRM = 'BSBA Human Resource Management';
const OPS = 'BSBA Operations Management';
const MKT = 'BSBA Marketing Management';
const FIN = 'BSBA Financial Management';
const FT = 'Full-time Faculty';
const PT = 'Part-time Faculty';

const cbm = [
  person('Dr. Kathryn D. Tria', 'Dean', COLLEGE, [CBM]),
  person('Dr. Jessie F. Sergote', 'Associate Dean', COLLEGE, [CBM, O]),

  // BSBA Human Resource Management
  person('Instr. Florencia A. Dela Cruz, MBA', 'Program Head', HRM, [CBM, O]),
  person('Asst. Prof. Luzviminda Paras', FT, HRM, [CBM]),
  person('Instr. Maria Helen R. Gunda', FT, HRM, [CBM]),
  person('Dr. John Philip G. Pamposa', PT, HRM, [CBM]),
  person('Instr. Cheryll Eileen B. Nillo', PT, HRM, [CBM]),
  person('Instr. Eileen P. Santos', PT, HRM, [CBM]),
  person('Instr. Lucky Lester B. Ople, CPA', PT, HRM, [CBM]),
  person('Atty. Johnson L. Villaruel', PT, HRM, [CBM]),
  person('Instr. Kenneth Michael A.', PT, HRM, [CBM]),

  // BSBA Operations Management
  person('Instr. Jessa C. Dionisio', 'Program Head', OPS, [CBM, O]),
  person('Instr. Reynante A. America', FT, OPS, [CBM]),
  person('Atty. Adrian Antazo', FT, OPS, [CBM]),
  person('Instr. Nestor W. Espenocilla', FT, OPS, [CBM]),
  person('Dr. Remil R. Yabut', PT, OPS, [CBM]),
  person('Dr. Marissa C. Marable', PT, OPS, [CBM]),
  person('Asst. Prof. Leonardo T. Cruz', PT, OPS, [CBM]),
  person('Instr. Harvey King P. De Leon', PT, OPS, [CBM]),
  person('Instr. Carla P. Labonete', PT, OPS, [CBM]),
  person('Instr. William B. Perez', PT, OPS, [CBM]),

  // BSBA Marketing Management
  // (Program Head Dr. Francis B. Banaag is listed under Offices + CBEA above)
  person('Dr. Crister Jane H. Cabejo', FT, MKT, [CBM]),
  person('Instr. Ian M. Tianero', PT, MKT, [CBM]),
  person('Instr. Aldren L. Lorica', PT, MKT, [CBM]),
  person('Instr. Gladys A. Isip, CPA', PT, MKT, [CBM]),

  // BSBA Financial Management
  person('Instr. Dan Christian L. Gabon, MBA', 'Program Head', FIN, [CBM]),
  person('Dr. Ferdinand C. Martinez', FT, FIN, [CBM]),
  person('Dr. Velissa C. Rubaya', FT, FIN, [CBM]),
  person('Asst. Prof. Dorina D. Barreto', FT, FIN, [CBM]),
  person('Asst. Prof. Jesusito E. Tiglao', FT, FIN, [CBM]),
  person('Dr. Michael L. De La Cruz', PT, FIN, [CBM]),
  person('Atty. Julian Tutanes', PT, FIN, [CBM]),
  person('Instr. Reynaldo V. Meneses Jr., CPA', PT, FIN, [CBM]),
  person('Instr. Mary Jane Garcia, CPA', PT, FIN, [CBM]),
  person('Instr. Mark Eugene Jose Lopez, CPA', PT, FIN, [CBM]),
  person('Instr. Rufo O. Dominguez', PT, FIN, [CBM]),
  person('Instr. Angel M. Bautista', PT, FIN, [CBM]),
];

// ---------- Institute of Computer Studies (ICS) ----------
const ics = [
  person('Dr. Lea S. Nisperos', 'Dean', 'Institute of Computer Studies', [ICS, O]),
  person('Instr. Noel V. Gutierrez', 'Associate Dean', 'Institute of Computer Studies', [ICS]),
];

// ---------- College of Arts and Sciences (CAS) ----------
// NOTE: the PDF gives no title for this person - fill in `position` once confirmed.
const cas = [
  person('Asst. Prof. Babylyn G. Retanan', '', 'College of Arts and Sciences', [CAS]),
];

// ---------- College of Education (CED) ----------
// The PDF lists no staff for CED yet.
const ced = [];

export const STAFF_DATA = [...offices, ...cbm, ...ics, ...cas, ...ced];

// ---------- Helpers ----------
const TITLES = /^(dr|prof|assoc|asst|instr|engr|arch|atty|mr|mrs|ms|mx)\.?$/i;
const SUFFIXES = /^(jr|sr|ii|iii|iv)\.?$/i;

// "Dr. Corazon D. Austria"                -> "CA"
// "Instr. Mary Jane Garcia, CPA"          -> "MG"  (credentials after the comma are ignored)
// "Instr. Reynaldo V. Meneses Jr., CPA"   -> "RM"  (Jr./Sr. ignored)
export function getInitials(fullName = '') {
  const parts = fullName
    .split(',')[0]
    .split(/\s+/)
    .filter((p) => p && !TITLES.test(p) && !SUFFIXES.test(p));
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// Lower-case, strip accents and punctuation ("Instr. Jake Jason M. Queddeng" -> "instr jake jason m queddeng")
const normalizeSearchText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Search by name, primary/secondary position, or primary/secondary office/program.
// Word order does not matter and a middle name can be skipped: "jake qued", "queddeng jake" and
// "jake queddeng" all find "Instr. Jake Jason M. Queddeng". (No typo tolerance on purpose.)
// Match concatenated name parts, even when an intervening name is omitted.
// Require at least three characters per piece to avoid matching arbitrary initials.
function matchesJoinedName(query, name) {
  if (query.length < 6 || query.length > 120) return false;
  const words = name.split(' ').filter((word) => word.length >= 3);
  const visit = (offset, used) => {
    if (offset === query.length) return true;
    for (let i = 0; i < words.length; i += 1) {
      if (used.has(i)) continue;
      const word = words[i];
      for (let n = 3; n <= word.length && offset + n <= query.length; n += 1) {
        if (!query.startsWith(word.slice(0, n), offset)) break;
        if (visit(offset + n, new Set([...used, i]))) return true;
      }
    }
    return false;
  };
  return visit(0, new Set());
}

export function filterStaff(list, query) {
  const q = normalizeSearchText(query);
  if (!q) return list;
  const tokens = q.split(' ');
  return list.filter((s) => {
    const fields = [s.name, s.position, s.secondaryPosition, s.office, s.secondaryOffice, s.room_code].map(normalizeSearchText);
    if (fields.some((f) => f.includes(q))) return true; // the whole phrase, as before
    if (tokens.length === 1 && matchesJoinedName(q, fields[0])) return true;
    const haystack = fields.join(' ');
    const words = haystack.split(' ');
    // 1-2 letter pieces (initials) must start a word; longer pieces may appear anywhere in a word
    return tokens.every((t) => (t.length < 3 ? words.some((w) => w.startsWith(t)) : haystack.includes(t)));
  });
}

const VALID_SECTION_IDS = new Set(STAFF_SECTIONS.map((s) => s.id));
const LEGACY_SECTION_MAP = { cbea: 'cbm' };

export function normalizeSectionId(sectionId) {
  if (!sectionId || typeof sectionId !== 'string') return 'offices';
  const key = sectionId.trim().toLowerCase();
  const mapped = LEGACY_SECTION_MAP[key] || key;
  return VALID_SECTION_IDS.has(mapped) ? mapped : 'offices';
}

// Split a staff list into the sections above (empty sections are left out)
export function groupStaffBySection(list) {
  return STAFF_SECTIONS.map((section) => ({
    ...section,
    staff: list.filter((person) => {
      const primary = normalizeSectionId(person.section || person.groups?.[0]);
      return primary === section.id;
    }),
  })).filter((section) => section.staff.length > 0);
}