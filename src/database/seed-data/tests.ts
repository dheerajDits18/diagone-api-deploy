import type { OrderTestInfo, QuestionSet, TestType } from "../../contracts/domain";

/** Vestibular and audiology panel, with the CPT codes practices order by. */
export const testCatalog: TestType[] = [
  { id: "aht", code: "AHR", name: "Active Head Rotation", cpt: "92546", description: "Vestibular autorotation (VAST) across head-movement frequencies.", testingPrompt: "Did you run VAST?" },
  { id: "abr", code: "ABR", name: "Auditory Brain Response", cpt: "92653", description: "Auditory nerve and brainstem pathway.", testingPrompt: "ABR" },
  { id: "cal", code: "Calorics", name: "Calorics", cpt: "92537", description: "Bithermal caloric irrigation of each ear.", testingPrompt: "Calorics" },
  { id: "cvemp", code: "cVEMP", name: "Cervical Vestibular Evoked Myogenic Potentials", cpt: "92517", description: "Saccule and inferior vestibular nerve.", testingPrompt: "C-Vestibular Evoked Myogenic Potentials" },
  { id: "ovemp", code: "oVEMP", name: "Ocular Vestibular Evoked Myogenic Potentials", cpt: "92518", description: "Utricle and superior vestibular nerve.", testingPrompt: "O-Vestibular Evoked Myogenic Potentials" },
  { id: "ecochg", code: "ECochG", name: "Electrocochleography", cpt: "92584", description: "SP/AP ratio for endolymphatic hydrops.", testingPrompt: "Electrocochleography" },
  { id: "oae", code: "OAE", name: "Otoacoustic Emissions", cpt: "92588", description: "Cochlear outer hair cell function.", testingPrompt: "Otoacoustic Emissions" },
  { id: "tymp", code: "Tymp", name: "Tympanometry & Reflexes", cpt: "92550", description: "Middle-ear function and acoustic reflexes.", testingPrompt: "Tympanometry & Reflexes" },
  { id: "ctsib", code: "CTSIB", name: "Clinical Test of Sensory Interaction on Balance", cpt: "97750", description: "Postural stability across sensory conditions.", testingPrompt: "Clinical Test of Sensory Interaction on Balance" },
];

export const testById = (id: string) => testCatalog.find((t) => t.id === id)!;

/** A sample test's details as an order carries them. */
export const orderTestInfo = (id: string): OrderTestInfo => {
  const { code, name, cpt, testingPrompt } = testById(id);
  return { code, name, cpt, testingPrompt, versionNo: 1 };
};

const yn = (id: string, prompt: string, extra: Partial<QuestionSet["questions"][number]> = {}) => ({ id, prompt, type: "yes_no" as const, required: true, ...extra });
const multi = (id: string, prompt: string, options: string[], extra: Partial<QuestionSet["questions"][number]> = {}) => ({ id, prompt, type: "multi_choice" as const, options, required: true, ...extra });

const EAR = ["Ringing in the ear", "Feeling of fullness/pressure in the ear", "Pain in ear", "Sudden hearing loss", "Sensitivity to loud sounds", "Does not apply"];

/** The 14-question medical history the technician completes with the patient. */
export const medicalHistorySet: QuestionSet = {
  id: "qs_medhist",
  name: "Medical History Information",
  version: 4,
  scope: "medical_history",
  questions: [
    yn("q1", "Do you currently experience any dizziness?"),
    { id: "q2", prompt: "When I feel dizzy, the dizziness usually lasts for?", type: "single_choice", options: ["Seconds", "Minutes", "Hours", "Days", "Does not apply"], required: true },
    yn("q3", "Do you have any idea that an episode is about to start?", { explainWhenYes: true, explainPrompt: "Please describe detail information" }),
    multi("q4", "Do you experience?", ["Imbalance/off-balance", "Clumsiness", "Falls", "I do not have imbalance"]),
    yn("q5", "Can you make your symptoms happen?"),
    multi("q6", "Do you have any of the following ear problems? (Left Ear)", EAR),
    multi("q7", "Do you have any of the following ear problems? (Right Ear)", EAR),
    yn("q8", "Do you have headaches?"),
    multi("q8b", "What does it feel like?", ["Front of head", "Temples", "Wraps around the head", "Left side of head", "Top of head", "Does not apply"], { showIf: { questionId: "q8", value: "yes" } }),
    yn("q9", "Have you been diagnosed with migraines?"),
    multi("q10", "Other neurological issues?", ["Memory loss", "Numbness throughout body", "Tingling throughout body", "Muscle weakness", "Paralysis", "Seizures", "Speech issues", "Movement coordination issues", "Stroke/TIA history", "Alzheimer's disease/dementia", "None of the above"]),
    multi("q11", "Other cardiovascular issues?", ["High blood pressure", "Low blood pressure", "Heart attack history", "Atrial fibrillation", "Fainting", "Stent placement", "None of the above"]),
    multi("q12", "Other pain issues?", ["Arthritis", "Low back pain", "High back pain", "Neck pain", "None of the above"]),
    multi("q13", "Any other medical diagnosis?", ["Osteoporosis", "High cholesterol", "Diabetes", "Lyme disease", "Cancer history", "Orthopedic issues", "Whiplash/cervical injury history", "Cold sores/fever blisters", "Shingles", "None of the above"]),
    multi("q14", "Please check if you are currently taking medication(s) for any of the following:", ["High blood pressure", "High cholesterol", "Chemotherapy", "Diuretics (water pill)", "Antibiotics", "Anxiety", "Depression", "None of the above"]),
  ],
};

export const declineReasons = [
  "Patient declined",
  "Patient felt unwell during testing",
  "Medical contraindication observed",
  "Equipment fault during the test",
  "Patient could not tolerate the procedure",
];

export const cstOptions = [
  "Normal cervical range of motion",
  "Reduced range of motion, testing tolerated",
  "Pain on rotation, positional testing modified",
  "Vertebral artery symptoms, positional testing skipped",
];

export const icd10Library = [
  { code: "G43.909", description: "Migraine, unspecified, not intractable" },
  { code: "G44.309", description: "Post-traumatic headache, not intractable" },
  { code: "H81.10", description: "BPPV, unspecified ear" },
  { code: "H81.11", description: "BPPV, right ear" },
  { code: "H81.12", description: "BPPV, left ear" },
  { code: "H81.01", description: "Ménière's disease, right ear" },
  { code: "H81.02", description: "Ménière's disease, left ear" },
  { code: "H81.20", description: "Vestibular neuronitis, unspecified ear" },
  { code: "H81.391", description: "Other peripheral vertigo, right ear" },
  { code: "H83.01", description: "Labyrinthitis, right ear" },
  { code: "H90.3", description: "Sensorineural hearing loss, bilateral" },
  { code: "H61.20", description: "Impacted cerumen, unspecified" },
  { code: "H72.91", description: "Unspecified perforation of tympanic membrane, right ear" },
  { code: "H93.19", description: "Tinnitus, unspecified ear" },
  { code: "R26.81", description: "Unsteadiness on feet" },
  { code: "R26.89", description: "Imbalance" },
  { code: "R42", description: "Dizziness and giddiness" },
  { code: "Z91.81", description: "History of falling" },
];
