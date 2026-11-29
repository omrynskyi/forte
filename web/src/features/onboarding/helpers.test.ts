import assert from "node:assert/strict";
import { test } from "node:test";

import {
  accountTypeLabel,
  bankFailureField,
  caStatusFor,
  defaultWithholdingForm,
  depositLabel,
  digitsOnly,
  emptyBankForm,
  emptyPersonalForm,
  firstIncompleteStep,
  formatAddress,
  formatSsnInput,
  maskedSsn,
  parseAllowances,
  personalErrorField,
  personalFormFromProfile,
  stepRedirect,
  toBankBody,
  toPersonalBody,
  toWithholdingBody,
  validateAccountNumber,
  validateBank,
  validateDob,
  validatePersonal,
  validateRouting,
  validateSsn,
  validateWithholding,
  validateZip,
  withholdingFormFromProfile,
  withholdingSummary,
} from "./helpers.ts";

const none = { personal_info: false, withholding: false, bank_account: false };

test("resume lands on the first step that is not done", () => {
  assert.equal(firstIncompleteStep(none), 1);
  assert.equal(firstIncompleteStep({ ...none, personal_info: true }), 2);
  assert.equal(firstIncompleteStep({ personal_info: true, withholding: true, bank_account: false }), 3);
  assert.equal(firstIncompleteStep({ personal_info: true, withholding: true, bank_account: true }), null);
  assert.equal(firstIncompleteStep(null), 1);
});

test("a later step is only reachable once the earlier ones are done", () => {
  assert.equal(stepRedirect(3, none), 1);
  assert.equal(stepRedirect(2, none), 1);
  assert.equal(stepRedirect(1, none), null);
  const afterOne = { ...none, personal_info: true };
  assert.equal(stepRedirect(2, afterOne), null);
  assert.equal(stepRedirect(3, afterOne), 2);
  // going back to a finished step is fine
  const afterTwo = { personal_info: true, withholding: true, bank_account: false };
  assert.equal(stepRedirect(1, afterTwo), null);
  assert.equal(stepRedirect(2, afterTwo), null);
  assert.equal(stepRedirect(3, afterTwo), null);
});

test("SSN input formats as the user types and ignores junk", () => {
  assert.equal(formatSsnInput("1"), "1");
  assert.equal(formatSsnInput("1234"), "123-4");
  assert.equal(formatSsnInput("12345"), "123-45");
  assert.equal(formatSsnInput("123456"), "123-45-6");
  assert.equal(formatSsnInput("123456789"), "123-45-6789");
  assert.equal(formatSsnInput("123-45-6789999"), "123-45-6789");
  assert.equal(formatSsnInput("abc12"), "12");
  assert.equal(digitsOnly("12-34 56", 4), "1234");
});

test("SSN needs nine digits", () => {
  assert.equal(validateSsn("123-45-6789"), undefined);
  assert.equal(validateSsn("123456789"), undefined);
  assert.match(validateSsn("123-45-678") ?? "", /nine digits/);
  assert.match(validateSsn("") ?? "", /nine digits/);
  assert.ok(validateSsn("12a-45-6789x"));
});

test("ZIP is 5 digits or ZIP+4", () => {
  assert.equal(validateZip("95122"), undefined);
  assert.equal(validateZip("95122-1234"), undefined);
  assert.ok(validateZip("9512"));
  assert.ok(validateZip("95122-12"));
  assert.ok(validateZip("abcde"));
});

test("routing is exactly 9 digits; account is 4 to 17", () => {
  assert.equal(validateRouting("110000000"), undefined);
  assert.ok(validateRouting("11000000"));
  assert.ok(validateRouting("1100000000"));
  assert.ok(validateRouting("11000000a"));
  assert.equal(validateAccountNumber("1234"), undefined);
  assert.equal(validateAccountNumber("12345678901234567"), undefined);
  assert.ok(validateAccountNumber("123"));
  assert.ok(validateAccountNumber("123456789012345678"));
  assert.ok(validateAccountNumber("12 34"));
});

test("date of birth must be a real past date", () => {
  const today = "2026-11-29";
  assert.equal(validateDob("1994-03-07", today), undefined);
  assert.equal(validateDob("2026-11-29", today), undefined);
  assert.match(validateDob("", today) ?? "", /Enter your date/);
  assert.match(validateDob("2026-11-30", today) ?? "", /future/);
  assert.ok(validateDob("2026-02-31", today));
  assert.ok(validateDob("1899-12-31", today));
  assert.ok(validateDob("not-a-date", today));
});

const filled = {
  ...emptyPersonalForm(),
  firstName: " Rosa ",
  lastName: "Delgado",
  dob: "1994-03-07",
  ssn: "123456789",
  line1: " 2207 Tully Road ",
  city: "San Jose",
  zip: "95122",
};

test("personal form: errors per field, none when complete", () => {
  assert.deepEqual(validatePersonal(filled, "2026-11-29"), {});
  const errors = validatePersonal(emptyPersonalForm(), "2026-11-29");
  assert.deepEqual(Object.keys(errors).sort(), ["city", "dob", "firstName", "lastName", "line1", "ssn", "zip"]);
});

test("personal body trims, dashes the SSN, forces CA and nulls an empty line 2", () => {
  const body = toPersonalBody(filled);
  assert.equal(body.first_name, "Rosa");
  assert.equal(body.ssn, "123-45-6789");
  assert.equal(body.address.line1, "2207 Tully Road");
  assert.equal(body.address.line2, null);
  assert.equal(body.address.state, "CA");
  assert.equal(toPersonalBody({ ...filled, line2: " Apt 4 " }).address.line2, "Apt 4");
});

test("editing prefills from the profile but never the SSN", () => {
  const form = personalFormFromProfile({
    first_name: "Rosa",
    last_name: "Delgado",
    dob: null,
    address: { line1: "1 Main", line2: null, city: "San Jose", zip: "95112" },
  });
  assert.equal(form.ssn, "");
  assert.equal(form.dob, "");
  assert.equal(form.line1, "1 Main");
  assert.equal(form.line2, "");
  assert.equal(personalFormFromProfile({ first_name: "A", last_name: "B", dob: "2000-01-01", address: null }).city, "");
});

test("server error codes map to the SSN or date of birth field", () => {
  assert.equal(personalErrorField("invalid_ssn"), "ssn");
  assert.equal(personalErrorField("invalid_dob"), "dob");
  assert.equal(personalErrorField("bank_verification_failed"), undefined);
  assert.equal(personalErrorField(undefined), undefined);
});

test("addresses and masked SSN read the way the design shows them", () => {
  assert.equal(
    formatAddress({ line1: "2207 Tully Road", line2: null, city: "San Jose", state: "CA", zip: "95122" }),
    "2207 Tully Road, San Jose, CA 95122",
  );
  assert.equal(
    formatAddress({ line1: "2207 Tully Road", line2: "Apt 4", city: "San Jose", state: "CA", zip: "95122" }),
    "2207 Tully Road, Apt 4, San Jose, CA 95122",
  );
  assert.equal(maskedSsn("4821"), "•••-••-4821");
  assert.equal(maskedSsn(null), "Not set");
});

test("withholding: defaults are valid and send integer cents", () => {
  const form = defaultWithholdingForm();
  assert.deepEqual(validateWithholding(form), {});
  assert.deepEqual(toWithholdingBody(form), {
    fed_filing_status: "single",
    fed_multiple_jobs: false,
    fed_dependents_cents: 0,
    fed_extra_cents: 0,
    ca_filing_status: "single",
    ca_allowances: 0,
    ca_extra_cents: 0,
  });
});

test("withholding: dollars become integer cents, blank means zero", () => {
  const body = toWithholdingBody({
    ...defaultWithholdingForm(),
    fedStatus: "married_jointly",
    caStatus: "married",
    multipleJobs: true,
    dependents: "$2,000",
    fedExtra: "12.5",
    caExtra: "",
    caAllowances: "3",
  });
  assert.equal(body.fed_dependents_cents, 200000);
  assert.equal(body.fed_extra_cents, 1250);
  assert.equal(body.ca_extra_cents, 0);
  assert.equal(body.ca_allowances, 3);
  assert.ok(Object.values(body).every((v) => typeof v !== "number" || Number.isInteger(v)));
});

test("withholding: bad money and allowances are caught", () => {
  const errors = validateWithholding({
    ...defaultWithholdingForm(),
    dependents: "lots",
    fedExtra: "1.234",
    caExtra: "-5",
    caAllowances: "21",
  });
  assert.deepEqual(Object.keys(errors).sort(), ["caAllowances", "caExtra", "dependents", "fedExtra"]);
  assert.equal(parseAllowances("0"), 0);
  assert.equal(parseAllowances("20"), 20);
  assert.equal(parseAllowances("21"), null);
  assert.equal(parseAllowances("1.5"), null);
  assert.equal(parseAllowances(""), null);
});

test("California status follows the federal one", () => {
  assert.equal(caStatusFor("single"), "single");
  assert.equal(caStatusFor("married_jointly"), "married");
  assert.equal(caStatusFor("head_of_household"), "head_of_household");
});

const saved = {
  fed_filing_status: "married_jointly" as const,
  fed_multiple_jobs: true,
  fed_dependents_cents: 400000,
  fed_extra_cents: 2500,
  ca_filing_status: "married" as const,
  ca_allowances: 2,
  ca_extra_cents: 0,
};

test("saved withholding round-trips through the form", () => {
  const form = withholdingFormFromProfile(saved);
  assert.equal(form.dependents, "4,000.00");
  assert.equal(form.fedExtra, "25.00");
  assert.deepEqual(toWithholdingBody(form), saved);
  assert.deepEqual(withholdingFormFromProfile(null), defaultWithholdingForm());
});

test("withholding summary is one plain line", () => {
  assert.equal(withholdingSummary(null), "Not set");
  assert.equal(
    withholdingSummary({ ...saved, fed_filing_status: "single", fed_multiple_jobs: false, fed_dependents_cents: 0, fed_extra_cents: 0, ca_allowances: 1 }),
    "Single or married filing separately · 1 CA allowance",
  );
  assert.equal(
    withholdingSummary(saved),
    "Married filing jointly · multiple jobs · $4,000.00 dependents · 2 CA allowances · $25.00 extra per paycheck",
  );
});

test("bank form: validates and sends the account type", () => {
  assert.deepEqual(Object.keys(validateBank(emptyBankForm())).sort(), ["account", "routing"]);
  const ok = { routing: " 110000000 ", account: "000123456789", accountType: "savings" as const };
  assert.deepEqual(validateBank(ok), {});
  assert.deepEqual(toBankBody(ok), {
    routing_number: "110000000",
    account_number: "000123456789",
    account_type: "savings",
  });
});

test("bank failure reasons land on the field they are about", () => {
  assert.equal(bankFailureField("That routing number isn't valid."), "routing");
  assert.equal(bankFailureField("The bank couldn't confirm this account."), "account");
  assert.equal(bankFailureField("Something else"), "account");
});

test("deposit labels match the design: 'Checking ending 6021'", () => {
  assert.equal(depositLabel({ account_type: "checking", account_last4: "6021" }), "Checking ending 6021");
  assert.equal(depositLabel({ account_type: "savings", account_last4: "3347" }), "Savings ending 3347");
  assert.equal(depositLabel(null), "No bank account yet");
  assert.equal(accountTypeLabel("savings"), "Savings");
});
