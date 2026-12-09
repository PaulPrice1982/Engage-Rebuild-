// England and Wales bank holidays, 2026 to 2028, embedded so delivery estimates never depend on a network call.
//
// Source: GOV.UK, https://www.gov.uk/bank-holidays.json, the "england-and-wales" division (its "date" values, including
// substitute days when a holiday falls at a weekend). This list is read at run time from this file only; nothing is
// fetched. REFRESH IT EVERY YEAR: add the next year from gov.uk bank-holidays.json and check the existing years against
// it (gov.uk sometimes adds or moves a holiday, as it did for coronations and jubilees).
//
// Outside the years listed here the delivery estimate is not given at all (estimatedDelivery returns null), so a stale
// file makes the assistant say nothing about a date rather than guess one.
export const BANK_HOLIDAYS_SOURCE='https://www.gov.uk/bank-holidays.json (england-and-wales)';
export const BANK_HOLIDAY_YEARS={first:2026,last:2028} as const;
export const ENGLAND_AND_WALES_BANK_HOLIDAYS:ReadonlyArray<{date:string;title:string}>=[
 {date:'2026-01-01',title:'New Year’s Day'},
 {date:'2026-04-03',title:'Good Friday'},
 {date:'2026-04-06',title:'Easter Monday'},
 {date:'2026-05-04',title:'Early May bank holiday'},
 {date:'2026-05-25',title:'Spring bank holiday'},
 {date:'2026-08-31',title:'Summer bank holiday'},
 {date:'2026-12-25',title:'Christmas Day'},
 {date:'2026-12-28',title:'Boxing Day (substitute day)'},
 {date:'2027-01-01',title:'New Year’s Day'},
 {date:'2027-03-26',title:'Good Friday'},
 {date:'2027-03-29',title:'Easter Monday'},
 {date:'2027-05-03',title:'Early May bank holiday'},
 {date:'2027-05-31',title:'Spring bank holiday'},
 {date:'2027-08-30',title:'Summer bank holiday'},
 {date:'2027-12-27',title:'Christmas Day (substitute day)'},
 {date:'2027-12-28',title:'Boxing Day (substitute day)'},
 {date:'2028-01-03',title:'New Year’s Day (substitute day)'},
 {date:'2028-04-14',title:'Good Friday'},
 {date:'2028-04-17',title:'Easter Monday'},
 {date:'2028-05-01',title:'Early May bank holiday'},
 {date:'2028-05-29',title:'Spring bank holiday'},
 {date:'2028-08-28',title:'Summer bank holiday'},
 {date:'2028-12-25',title:'Christmas Day'},
 {date:'2028-12-26',title:'Boxing Day'},
];
export const BANK_HOLIDAY_DATES:ReadonlySet<string>=new Set(ENGLAND_AND_WALES_BANK_HOLIDAYS.map(h=>h.date));
