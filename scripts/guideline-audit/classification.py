"""The manual classification of every candidate sentence found by build_audit.py.

Each sentence of the guideline that contains prohibition wording was read in its context in the PDF and given one
code. The decisions are recorded here, apart from the code, so they can be checked one by one and so the counts in
docs/rule-traceability.md are computed from them rather than typed by hand.

Codes for sentences that are not drug contraindications:
  NOT_DRUG  advice that is not about a medicine (diet, procedures, referral, ...)
  NOT_CI    about a medicine, but a dose, duration, administration, product, counselling or policy instruction, a
            statement that names no condition, or heading or table text that the search caught
  DUP       a verbatim repeat of a sentence already counted (the value names the first one)
Codes for drug contraindication statements:
  ENC       encoded in contraindication_rules.json (the value names the rule); "partly" in the note means only the
            part that PRMS can record is encoded
  GAP       drug and condition can both be recorded in PRMS, but no rule encodes it. The audit found three (S031,
            S082, S167b); they were then encoded as CR20, CR21 and CR22 and are listed in ADDED_AFTER_AUDIT
  CAT       the drug or the condition is not in the prototype's drug or diagnosis catalogue
  AGE       the restriction depends on the patient's age
  LACT      the restriction is for breastfeeding, which PRMS does not record
  ALLERGY   the restriction is for a hypersensitivity
  CLIN      needs a measurement or laboratory value (blood pressure, heart rate, urine output, ...)
  DOSE      the restriction applies only to some doses
  JUDGE     needs clinical judgement, an examination finding or a severity qualifier (includes relative
            contraindications)
Values: (code, rule or drug, note). S167 holds two statements; its second half is S167b.
"""

ADDED_AFTER_AUDIT = {"S031": "CR20", "S082": "CR21", "S167b": "CR22"}

C = {
 "S001": ("ENC", "CR19", ""), "S002": ("CLIN", "nitrates", "bradycardia, SBP < 90 mmHg"),
 "S003": ("CAT", "thrombolytics", "active bleeding, bleeding diathesis, stroke within 3 months, intracranial tumour: not in the diagnosis list"),
 "S004": ("JUDGE", "thrombolytics", "relative contraindications"), "S005": ("NOT_DRUG", "", ""), "S006": ("NOT_DRUG", "", ""),
 "S007": ("ENC", "CR17", ""), "S008": ("NOT_DRUG", "", ""), "S009": ("NOT_CI", "", "no condition named"),
 "S010": ("ENC", "CR01", "partly: heart failure is not in the diagnosis list"), "S011": ("ENC", "CR04", "the caution for women of reproductive age is not a prohibition"),
 "S012": ("NOT_CI", "", "heading text and adverse effects"), "S013": ("NOT_DRUG", "", ""), "S014": ("AGE", "", "child"),
 "S015": ("AGE", "", "children under 10 kg"), "S016": ("NOT_DRUG", "", ""), "S017": ("AGE", "aspirin", "child"),
 "S018": ("NOT_CI", "", "dose interval"), "S019": ("NOT_CI", "", "dose frequency"), "S020": ("NOT_CI", "", "duration of use"),
 "S021": ("NOT_CI", "ergotamine", "dose limit"), "S022": ("AGE", "", "children"), "S023": ("NOT_DRUG", "", ""), "S024": ("AGE", "", "child"),
 "S025": ("NOT_CI", "diazepam", "administration"), "S026": ("CAT", "mannitol", "congestive cardiac failure, pulmonary oedema"),
 "S027": ("NOT_DRUG", "", ""), "S028": ("NOT_DRUG", "", ""), "S029": ("ENC", "CR13", ""), "S030": ("NOT_CI", "", "non-specific"),
 "S031": ("ENC", "CR20", "carbamazepine in pregnancy"), "S032": ("ENC", "CR06", ""), "S033": ("NOT_CI", "paraldehyde", "product quality"),
 "S034": ("NOT_CI", "", "general prescribing practice"), "S035": ("NOT_DRUG", "", ""), "S036": ("NOT_DRUG", "", ""), "S037": ("NOT_DRUG", "", ""),
 "S038": ("NOT_CI", "diazepam", "administration"), "S039": ("NOT_DRUG", "", ""), "S040": ("NOT_DRUG", "", ""), "S041": ("NOT_DRUG", "", ""),
 "S042": ("NOT_CI", "", "adherence"), "S043": ("NOT_DRUG", "", ""), "S044": ("NOT_CI", "diazepam", "administration"), "S045": ("NOT_DRUG", "", ""),
 "S046": ("CAT", "clindamycin", "acute porphyria"), "S047": ("AGE", "tetracyclines", "under 12 years"), "S048": ("ENC", "CR07", ""),
 "S049": ("NOT_CI", "metronidazole", "counselling: alcohol"), "S050": ("DUP", "S048", ""), "S051": ("DUP", "S049", ""),
 "S052": ("ENC", "CR03", ""), "S053": ("AGE", "aspirin", "under 16 years"), "S054": ("NOT_DRUG", "", ""), "S055": ("NOT_CI", "", ""),
 "S056": ("NOT_DRUG", "", ""), "S057": ("NOT_DRUG", "", ""), "S058": ("NOT_CI", "", "heading text"), "S059": ("CAT", "ear drops", "acute otitis media"),
 "S060": ("JUDGE", "ototoxic topical antibiotics", "tympanic perforation (examination finding)"), "S061": ("NOT_DRUG", "", ""),
 "S062": ("AGE", "", "under 1 year"), "S063": ("AGE", "", "under 2 years"), "S064": ("NOT_CI", "", "heading and dose table"),
 "S065": ("NOT_CI", "", "duration"), "S066": ("NOT_DRUG", "", ""), "S067": ("NOT_DRUG", "", ""), "S068": ("AGE", "", "children"),
 "S069": ("NOT_CI", "", "heading text"), "S070": ("NOT_DRUG", "", ""), "S071": ("NOT_CI", "", "heading text"), "S072": ("NOT_DRUG", "", ""),
 "S073": ("NOT_DRUG", "", ""), "S074": ("AGE", "", "under 2 years"), "S075": ("NOT_CI", "", ""), "S076": ("NOT_DRUG", "", ""),
 "S077": ("NOT_DRUG", "", ""), "S078": ("NOT_DRUG", "", ""), "S079": ("NOT_CI", "metformin", "refers to contraindications in general"),
 "S080": ("NOT_CI", "", ""), "S081": ("ENC", "CR11", "poor kidney and liver function read as the diagnoses chronic kidney disease and chronic liver disease"),
 "S082": ("ENC", "CR21", "partly: oral anti-diabetics in pregnancy; type 1 diabetes is not in the diagnosis list and breastfeeding is not recorded"),
 "S083": ("ENC", "CR11", "sulphonylureas in liver disease; the caution in kidney disease is not a prohibition"),
 "S084": ("CAT", "two products of one group", "the catalogue holds one product of each group"), "S085": ("NOT_DRUG", "", ""),
 "S086": ("AGE", "orlistat", "children"), "S087": ("NOT_CI", "thyroxine", "therapeutic advice"), "S088": ("AGE", "radioiodine", "under 21 years"),
 "S089": ("LACT", "carbimazole, propylthiouracil", ""), "S090": ("JUDGE", "atropine drops", "risk of acute glaucoma"), "S091": ("AGE", "", "under 12 years"),
 "S092": ("JUDGE", "topical steroids", "active microbial ulcer (examination finding)"), "S093": ("NOT_DRUG", "", ""), "S094": ("NOT_CI", "steroids", "overuse"),
 "S095": ("NOT_DRUG", "", ""), "S096": ("ENC", "CR02", ""), "S097": ("ENC", "CR14", "partly: systemic acidosis (laboratory finding) and sulphonamide allergy are not recorded"),
 "S098": ("CAT", "pilocarpine", "retinal detachment, pathological myopia"), "S099": ("CAT", "steroid eye drops", "infective conjunctivitis"),
 "S100": ("NOT_DRUG", "", ""), "S101": ("NOT_CI", "ofloxacin eye drops", "duration"), "S102": ("CAT", "steroid eye drops", "ophthalmia neonatorum"),
 "S103": ("NOT_CI", "steroids", "duration"), "S104": ("AGE", "tetracycline", "young children"), "S105": ("AGE", "tetracycline", "young children"),
 "S106": ("NOT_CI", "", "traditional eye medication"), "S107": ("ENC", "CR07", "first trimester; trimester is not recorded, so the rule applies to the whole pregnancy"),
 "S108": ("NOT_CI", "metronidazole", "counselling: alcohol"), "S109": ("ENC", "CR09", "partly: the age limit is not encoded"),
 "S110": ("NOT_DRUG", "", ""), "S111": ("NOT_CI", "", "non-specific"), "S112": ("CAT", "NSAIDs", "gastritis"), "S113": ("NOT_DRUG", "", ""),
 "S114": ("CAT", "narcotic analgesics", "pancreatitis"), "S115": ("ENC", "CR03", "NSAIDs in peptic ulcer disease"),
 "S116": ("CAT", "potassium-containing fluids", "acute kidney injury"), "S117": ("NOT_CI", "", "non-specific (nephrotoxins)"),
 "S118": ("NOT_CI", "", "treatment target"), "S119": ("NOT_CI", "", "non-specific (nephrotoxins)"), "S120": ("DOSE", "metronidazole", "high doses in pregnancy and breastfeeding"),
 "S121": ("ENC", "CR07", "first trimester; applied to the whole pregnancy"), "S122": ("NOT_DRUG", "", ""),
 "S123": ("ENC", "CR08", "partly: age and breastfeeding are not encoded"), "S124": ("ENC", "CR12", ""), "S125": ("CAT", "erythromycin estolate", "pregnancy"),
 "S126": ("NOT_CI", "erythromycin", "administration"), "S127": ("ENC", "CR09", "partly: age and breastfeeding are not encoded"),
 "S128": ("ALLERGY", "co-trimoxazole", "sulphonamide or trimethoprim hypersensitivity; porphyria is not in the diagnosis list"),
 "S129": ("JUDGE", "co-trimoxazole", "severe renal or hepatic impairment"), "S130": ("NOT_DRUG", "", ""), "S131": ("NOT_CI", "", ""),
 "S132": ("ALLERGY", "penicillin", ""), "S133": ("DUP", "S120", ""), "S134": ("DUP", "S121", ""), "S135": ("NOT_CI", "", ""),
 "S136": ("CAT", "fluconazole", "pregnancy"), "S137": ("NOT_CI", "", "non-specific"), "S138": ("NOT_CI", "", "blood transfusion"),
 "S139": ("ALLERGY", "intravenous iron", ""), "S140": ("AGE", "intravenous iron", "under 14 years"), "S141": ("CAT", "intravenous iron", "first trimester"),
 "S142": ("NOT_CI", "oral iron", "timing"), "S143": ("NOT_DRUG", "", ""), "S144": ("AGE", "", "child"), "S145": ("ALLERGY", "cytotoxics", ""),
 "S146": ("NOT_DRUG", "", ""), "S147": ("NOT_DRUG", "", ""), "S148": ("NOT_DRUG", "", ""), "S149": ("ALLERGY", "cytotoxics", ""),
 "S150": ("NOT_DRUG", "", ""), "S151": ("NOT_DRUG", "", ""), "S152": ("NOT_DRUG", "", ""), "S153": ("AGE", "", "under 16 years"),
 "S154": ("AGE", "", "children"), "S155": ("JUDGE", "", "suspected raised intracranial pressure"), "S156": ("NOT_CI", "cytotoxics", "occupational exposure"),
 "S157": ("NOT_CI", "", "repeat prescriptions"), "S158": ("NOT_CI", "", ""), "S159": ("AGE", "paracetamol", "under 3 months"),
 "S160": ("AGE", "aspirin", "under 16 years"), "S161": ("CAT", "antibiotics", "shiga-toxin producing E. coli infection"), "S162": ("NOT_CI", "", "heading text"),
 "S163": ("CAT", "mebendazole", "pregnancy"), "S164": ("NOT_CI", "dolutegravir", "permissive statement"), "S165": ("NOT_CI", "", "table text"),
 "S166": ("ENC", "CR18", "partly: dofetilide is not in the catalogue"), "S167": ("ENC", "CR15", "the same sentence also says efavirenz should not be used in pregnancy: the second half is S167b"),
 "S167b": ("ENC", "CR22", "efavirenz in pregnancy"), "S168": ("AGE", "", "under 4 years"), "S169": ("CAT", "nevirapine", "post-exposure prophylaxis (an indication, not a diagnosis)"),
 "S170": ("NOT_CI", "", ""), "S171": ("NOT_CI", "", ""), "S172": ("NOT_CI", "quinine", "infusion rate"), "S173": ("NOT_CI", "", "treatment policy"),
 "S174": ("CAT", "mefloquine", "cerebral malaria"), "S175": ("NOT_DRUG", "", ""), "S176": ("CAT", "mefloquine", "children under 8, pregnancy"),
 "S177": ("NOT_CI", "", "table text"), "S178": ("NOT_DRUG", "", ""), "S179": ("NOT_DRUG", "", ""), "S180": ("NOT_CI", "", "table text"),
 "S181": ("NOT_CI", "", ""), "S182": ("AGE", "", "child and adolescent"), "S183": ("AGE", "", "children and adolescents"), "S184": ("NOT_DRUG", "", ""),
 "S185": ("NOT_DRUG", "", ""), "S186": ("NOT_DRUG", "", ""), "S187": ("NOT_DRUG", "", ""), "S188": ("NOT_CI", "", "heading text"), "S189": ("NOT_DRUG", "", ""),
 "S190": ("NOT_CI", "", "substance use"), "S191": ("AGE", "", "child"), "S192": ("NOT_CI", "", "over-medication"), "S193": ("NOT_CI", "", "heading text"),
 "S194": ("NOT_CI", "sedatives", "duration"), "S195": ("NOT_DRUG", "", ""), "S196": ("AGE", "", "under 18 years"), "S197": ("AGE", "", "child"),
 "S198": ("CAT", "cefuroxime", "pregnancy, renal impairment"), "S199": ("NOT_CI", "decongestants", "duration"), "S200": ("NOT_CI", "", ""),
 "S201": ("NOT_CI", "", "dose limit"), "S202": ("CAT", "aminophylline", "arrhythmias, hyperthyroidism; also the elderly"), "S203": ("NOT_DRUG", "", ""),
 "S204": ("NOT_DRUG", "", ""), "S205": ("JUDGE", "antitussives", "type of cough"), "S206": ("AGE", "", "children"), "S207": ("NOT_CI", "", ""),
 "S208": ("NOT_DRUG", "", ""), "S209": ("NOT_CI", "quinolones", "public-health policy"), "S210": ("NOT_CI", "", "heading text"),
 "S211": ("ALLERGY", "co-amoxiclav", "penicillin hypersensitivity"), "S212": ("CAT", "oestrogen", "antiphospholipid syndrome"), "S213": ("ENC", "CR05", ""),
 "S214": ("NOT_CI", "", ""), "S215": ("NOT_DRUG", "", ""), "S216": ("NOT_DRUG", "", ""), "S217": ("NOT_DRUG", "", ""), "S218": ("NOT_DRUG", "", ""),
 "S219": ("NOT_DRUG", "", ""), "S220": ("CAT", "probenecid", "renal impairment"), "S221": ("NOT_CI", "", "heading text"), "S222": ("NOT_DRUG", "", ""),
 "S223": ("NOT_DRUG", "", ""), "S224": ("NOT_CI", "intra-articular steroid", "frequency"), "S225": ("NOT_CI", "", ""), "S226": ("NOT_DRUG", "", ""),
 "S227": ("NOT_DRUG", "", ""), "S228": ("NOT_DRUG", "", ""), "S229": ("ENC", "CR09", "partly: the age limit is not encoded"), "S230": ("NOT_DRUG", "", ""),
 "S231": ("CAT", "smallpox vaccine", "atopic dermatitis"), "S232": ("NOT_CI", "topical steroids", "application"), "S233": ("NOT_CI", "topical steroids", "application"),
 "S234": ("NOT_CI", "topical steroids", "application"), "S235": ("NOT_CI", "topical steroids", "duration"), "S236": ("NOT_CI", "topical steroids", "quantity"),
 "S237": ("NOT_DRUG", "", ""), "S238": ("NOT_DRUG", "", ""), "S239": ("NOT_DRUG", "", ""), "S240": ("NOT_DRUG", "", ""), "S241": ("NOT_DRUG", "", ""),
 "S242": ("NOT_CI", "", "polypharmacy in general"), "S243": ("NOT_CI", "", "herbal products"), "S244": ("NOT_CI", "", ""), "S245": ("NOT_DRUG", "", ""),
 "S246": ("DOSE", "", "high-dose regimens in pregnancy"), "S247": ("NOT_CI", "", "counselling: alcohol"), "S248": ("CAT", "ivermectin", "Loa loa infection"),
 "S249": ("CAT", "ivermectin", "central nervous system disease"), "S250": ("NOT_DRUG", "", ""), "S251": ("CAT", "ivermectin", "pregnancy"),
 "S252": ("LACT", "ivermectin", ""), "S253": ("NOT_CI", "", ""), "S254": ("NOT_DRUG", "", ""), "S255": ("AGE", "benzyl benzoate", "children"),
 "S256": ("NOT_CI", "triamcinolone", "application"), "S257": ("AGE", "", "children"), "S258": ("NOT_CI", "", "non-specific"), "S259": ("NOT_CI", "", "application"),
 "S260": ("NOT_CI", "", ""), "S261": ("NOT_CI", "", "heading text"), "S262": ("JUDGE", "topical agent", "inflamed, broken or infected skin"),
 "S263": ("NOT_CI", "", "application"), "S264": ("ALLERGY", "topical agent", "the other parts are application instructions"), "S265": ("NOT_CI", "", "application"),
 "S266": ("ENC", "CR10", "partly: breastfeeding is not recorded"), "S267": ("NOT_CI", "", ""), "S268": ("NOT_DRUG", "", ""), "S269": ("NOT_DRUG", "", ""),
 "S270": ("NOT_DRUG", "", ""), "S271": ("NOT_DRUG", "", ""), "S272": ("NOT_DRUG", "", ""), "S273": ("NOT_DRUG", "", ""), "S274": ("NOT_CI", "", "application"),
 "S275": ("NOT_CI", "", "application"), "S276": ("NOT_CI", "", "application"), "S277": ("NOT_CI", "", ""), "S278": ("NOT_CI", "", "application"),
 "S279": ("CAT", "oral with topical antibiotics", "topical antibiotics are not in the catalogue"), "S280": ("ENC", "CR08", "partly: the age limit is not encoded"),
 "S281": ("CAT", "erythromycin", "astemizole, terfenadine"), "S282": ("CAT", "isotretinoin", "pregnancy"), "S283": ("NOT_CI", "", "counselling"),
 "S284": ("NOT_CI", "", "heading of a prevention list"), "S285": ("AGE", "", "children"), "S286": ("NOT_CI", "", ""), "S287": ("AGE", "", "under 1 year"),
 "S288": ("AGE", "", "under 12 years"), "S289": ("NOT_CI", "ranitidine", "therapeutic advice"), "S290": ("NOT_DRUG", "", ""), "S291": ("NOT_CI", "", "non-specific"),
 "S292": ("CAT", "doxepin", "recent myocardial infarction, arrhythmias, glaucoma, severe liver disease"), "S293": ("NOT_CI", "", "non-specific"),
 "S294": ("CAT", "systemic psoralen", ""), "S295": ("NOT_DRUG", "", ""), "S296": ("NOT_DRUG", "", ""), "S297": ("NOT_DRUG", "", ""), "S298": ("NOT_CI", "", "blood transfusion"),
 "S299": ("NOT_DRUG", "", ""), "S300": ("NOT_CI", "", ""), "S301": ("NOT_DRUG", "", ""), "S302": ("NOT_DRUG", "", ""), "S303": ("NOT_DRUG", "", ""),
 "S304": ("NOT_DRUG", "", ""), "S305": ("NOT_DRUG", "", ""), "S306": ("CLIN", "aminoglycosides", "urine output"), "S307": ("NOT_CI", "", ""), "S308": ("NOT_CI", "", "blood transfusion"),
}
