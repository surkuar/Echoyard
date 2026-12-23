/**
 * Fake-data generators for the `{{$random…}}` dynamic variables, named as in
 * Postman so imported collections work unchanged. Small built-in word lists
 * keep the bundle light; values are plausible, not realistic.
 */

const pick = <T>(list: readonly T[]): T =>
  list[Math.floor(Math.random() * list.length)];
const int = (min: number, max: number) =>
  min + Math.floor(Math.random() * (max - min + 1));
const digits = (n: number) =>
  Array.from({ length: n }, () => int(0, 9)).join("");
const hex = (n: number) =>
  Array.from({ length: n }, () => int(0, 15).toString(16)).join("");
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";
const alnum = (n: number) =>
  Array.from({ length: n }, () => pick([...ALNUM])).join("");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const times = (n: number, f: () => string, sep: string) =>
  Array.from({ length: n }, f).join(sep);

const FIRST_NAMES = [
  "Ava",
  "Liam",
  "Olivia",
  "Noah",
  "Emma",
  "Mateo",
  "Sophia",
  "Arjun",
  "Mia",
  "Lucas",
  "Priya",
  "Ethan",
  "Chloe",
  "Kenji",
  "Zara",
  "Omar",
  "Isla",
  "Diego",
  "Hana",
  "Leo",
  "Nora",
  "Ravi",
  "Elena",
  "Samuel",
] as const;
const LAST_NAMES = [
  "Smith",
  "Garcia",
  "Kumar",
  "Nguyen",
  "Müller",
  "Rossi",
  "Tanaka",
  "Johnson",
  "Silva",
  "Kowalski",
  "Okafor",
  "Brown",
  "Chen",
  "Hansen",
  "Martin",
  "Lopez",
  "Patel",
  "Dubois",
  "Novak",
  "Walker",
  "Ivanova",
] as const;
const PREFIXES = ["Mr.", "Ms.", "Mrs.", "Dr.", "Miss"] as const;
const SUFFIXES = ["Jr.", "Sr.", "II", "III", "PhD", "MD"] as const;
const JOB_DESCRIPTORS = [
  "Lead",
  "Senior",
  "Principal",
  "Junior",
  "Chief",
  "Global",
  "Regional",
  "Dynamic",
  "Internal",
  "Corporate",
] as const;
const JOB_AREAS = [
  "Security",
  "Marketing",
  "Data",
  "Infrastructure",
  "Quality",
  "Research",
  "Operations",
  "Mobility",
  "Accounts",
  "Integration",
  "Branding",
] as const;
const JOB_TYPES = [
  "Engineer",
  "Designer",
  "Analyst",
  "Manager",
  "Architect",
  "Consultant",
  "Developer",
  "Specialist",
  "Coordinator",
  "Administrator",
] as const;
const CITIES = [
  "Lisbon",
  "Austin",
  "Osaka",
  "Nairobi",
  "Toronto",
  "Bengaluru",
  "Lyon",
  "Melbourne",
  "Bogotá",
  "Oslo",
  "Seoul",
  "Krakow",
  "Denver",
  "Cape Town",
] as const;
const STREETS = [
  "Maple",
  "Oak",
  "Cedar",
  "Elm",
  "Harbor",
  "Hill",
  "Lake",
  "Park",
  "River",
  "Sunset",
  "Willow",
  "Station",
] as const;
const STREET_TYPES = [
  "Street",
  "Avenue",
  "Road",
  "Lane",
  "Way",
  "Drive",
] as const;
const COUNTRIES: readonly [string, string][] = [
  ["Portugal", "PT"],
  ["United States", "US"],
  ["Japan", "JP"],
  ["Kenya", "KE"],
  ["Canada", "CA"],
  ["India", "IN"],
  ["France", "FR"],
  ["Australia", "AU"],
  ["Colombia", "CO"],
  ["Norway", "NO"],
  ["South Korea", "KR"],
  ["Poland", "PL"],
  ["Germany", "DE"],
  ["Brazil", "BR"],
  ["South Africa", "ZA"],
];
const CURRENCIES: readonly [string, string, string][] = [
  ["USD", "US Dollar", "$"],
  ["EUR", "Euro", "€"],
  ["GBP", "Pound Sterling", "£"],
  ["JPY", "Yen", "¥"],
  ["INR", "Indian Rupee", "₹"],
  ["CAD", "Canadian Dollar", "$"],
  ["AUD", "Australian Dollar", "$"],
  ["CHF", "Swiss Franc", "CHF"],
  ["BRL", "Brazilian Real", "R$"],
  ["KRW", "Won", "₩"],
];
const COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "indigo",
  "violet",
  "pink",
  "brown",
  "black",
  "white",
  "gray",
  "gold",
  "silver",
  "cyan",
] as const;
const DOMAIN_SUFFIXES = [
  "com",
  "net",
  "org",
  "io",
  "dev",
  "info",
  "biz",
] as const;
const DOMAIN_WORDS = [
  "acme",
  "globex",
  "initech",
  "umbrella",
  "stark",
  "wayne",
  "hooli",
  "vandelay",
  "soylent",
  "tyrell",
  "cyberdyne",
  "wonka",
] as const;
const COMPANY_SUFFIXES = [
  "Inc",
  "LLC",
  "Group",
  "and Sons",
  "Ltd",
  "GmbH",
] as const;
const ADJECTIVES = [
  "quick",
  "bright",
  "silent",
  "brave",
  "calm",
  "eager",
  "fancy",
  "gentle",
  "happy",
  "jolly",
  "kind",
  "lively",
  "proud",
  "witty",
  "bold",
  "clever",
] as const;
const NOUNS = [
  "river",
  "monitor",
  "bridge",
  "pixel",
  "garden",
  "rocket",
  "matrix",
  "circuit",
  "harbor",
  "protocol",
  "array",
  "bandwidth",
  "card",
  "sensor",
] as const;
const VERBS = [
  "compress",
  "parse",
  "navigate",
  "index",
  "connect",
  "generate",
  "hack",
  "transmit",
  "bypass",
  "override",
  "synthesize",
  "calculate",
  "quantify",
] as const;
const ING_VERBS = VERBS.map(
  (v) => (v.endsWith("e") ? v.slice(0, -1) : v) + "ing",
);
const BS_ADJECTIVES = [
  "scalable",
  "seamless",
  "real-time",
  "end-to-end",
  "cross-platform",
  "frictionless",
  "robust",
  "sticky",
  "best-of-breed",
  "holistic",
] as const;
const BS_BUZZ = [
  "leverage",
  "streamline",
  "empower",
  "orchestrate",
  "monetize",
  "reinvent",
  "incentivize",
  "syndicate",
  "unleash",
  "transform",
] as const;
const BS_NOUNS = [
  "synergies",
  "platforms",
  "paradigms",
  "experiences",
  "channels",
  "networks",
  "solutions",
  "deliverables",
  "mindshare",
  "ecosystems",
] as const;
const LOREM = (
  "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod " +
  "tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam " +
  "quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo"
).split(" ");
const PRODUCT_ADJECTIVES = [
  "Ergonomic",
  "Rustic",
  "Sleek",
  "Handmade",
  "Practical",
  "Intelligent",
  "Refined",
  "Small",
  "Generic",
  "Gorgeous",
  "Licensed",
  "Awesome",
] as const;
const MATERIALS = [
  "Steel",
  "Wooden",
  "Concrete",
  "Plastic",
  "Cotton",
  "Granite",
  "Rubber",
  "Metal",
  "Soft",
  "Fresh",
  "Frozen",
  "Bronze",
] as const;
const PRODUCTS = [
  "Chair",
  "Car",
  "Computer",
  "Keyboard",
  "Mouse",
  "Bike",
  "Ball",
  "Gloves",
  "Pants",
  "Shirt",
  "Table",
  "Shoes",
  "Hat",
  "Towels",
  "Soap",
  "Lamp",
] as const;
const DEPARTMENTS = [
  "Books",
  "Movies",
  "Music",
  "Games",
  "Electronics",
  "Computers",
  "Home",
  "Garden",
  "Tools",
  "Grocery",
  "Health",
  "Beauty",
  "Toys",
  "Sports",
] as const;
const TRANSACTION_TYPES = [
  "deposit",
  "withdrawal",
  "payment",
  "invoice",
] as const;
const DB_COLUMNS = [
  "id",
  "title",
  "name",
  "email",
  "password",
  "token",
  "group",
  "category",
  "status",
  "comment",
  "createdAt",
  "updatedAt",
] as const;
const DB_TYPES = [
  "int",
  "varchar",
  "text",
  "date",
  "datetime",
  "boolean",
  "bigint",
  "decimal",
  "float",
  "timestamp",
  "json",
  "uuid",
] as const;
const DB_COLLATIONS = [
  "utf8_unicode_ci",
  "utf8_general_ci",
  "utf8mb4_bin",
  "ascii_bin",
  "latin1_swedish_ci",
  "cp1250_general_ci",
] as const;
const DB_ENGINES = [
  "InnoDB",
  "MyISAM",
  "MEMORY",
  "CSV",
  "ARCHIVE",
  "BLACKHOLE",
] as const;
const FILE_TYPES: readonly [string, string, string][] = [
  ["application", "json", "application/json"],
  ["application", "pdf", "application/pdf"],
  ["application", "zip", "application/zip"],
  ["image", "png", "image/png"],
  ["image", "jpg", "image/jpeg"],
  ["text", "txt", "text/plain"],
  ["text", "csv", "text/csv"],
  ["audio", "mp3", "audio/mpeg"],
  ["video", "mp4", "video/mp4"],
];
const DIRECTORIES = [
  "/usr/local",
  "/var/log",
  "/home/user",
  "/opt/app",
  "/tmp",
  "/etc",
] as const;
const LOCALES = [
  "en",
  "en_US",
  "fr",
  "de",
  "es",
  "pt_BR",
  "ja",
  "hi",
  "ko",
  "pl",
] as const;
const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
] as const;
const ABBREVIATIONS = [
  "HTTP",
  "JSON",
  "XML",
  "SQL",
  "TCP",
  "SSL",
  "API",
  "CSS",
  "RAM",
  "SMTP",
  "FTP",
  "PCI",
  "AGP",
  "SAS",
  "ADP",
  "EXE",
] as const;
const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const firstName = () => pick(FIRST_NAMES);
const lastName = () => pick(LAST_NAMES);
const ascii = (s: string) =>
  s.normalize("NFD").replace(/[^\w]/g, "").toLowerCase();
const userName = () =>
  `${ascii(firstName())}${pick([".", "_", ""])}${ascii(lastName())}${int(1, 99)}`;
const domainWord = () => pick(DOMAIN_WORDS);
const domainName = () => `${domainWord()}.${pick(DOMAIN_SUFFIXES)}`;
const loremWord = () => pick(LOREM);
const loremWords = (n = 3) => times(n, loremWord, " ");
const loremSentence = () => cap(loremWords(int(5, 10))) + ".";
const loremSentences = () => times(int(2, 4), loremSentence, " ");
const loremParagraph = () => times(int(3, 5), loremSentence, " ");
const day = 24 * 60 * 60 * 1000;
const dateIn = (fromDays: number, toDays: number) =>
  new Date(
    Date.now() + int(fromDays, toDays) * day + int(0, day - 1),
  ).toString();
const fileType = () => pick(FILE_TYPES);
const fileName = () => `${loremWord()}_${loremWord()}.${fileType()[1]}`;

/** Each generator with the hover text that describes it. */
export const FAKE_DATA: Record<string, [string, () => string]> = {
  // Text, numbers and colours
  $randomAlphaNumeric: ["A random letter or digit", () => alnum(1)],
  $randomBoolean: ["true or false", () => String(Math.random() < 0.5)],
  $randomColor: ["A colour name", () => pick(COLORS)],
  $randomHexColor: ["A hex colour such as #3fa2c4", () => `#${hex(6)}`],
  $randomAbbreviation: [
    "An abbreviation such as SQL",
    () => pick(ABBREVIATIONS),
  ],
  // Internet
  $randomIP: [
    "An IPv4 address",
    () => times(4, () => String(int(0, 255)), "."),
  ],
  $randomIPV6: ["An IPv6 address", () => times(8, () => hex(4), ":")],
  $randomMACAddress: ["A MAC address", () => times(6, () => hex(2), ":")],
  $randomPassword: ["A 15-character password", () => alnum(15)],
  $randomLocale: ["A locale such as en_US", () => pick(LOCALES)],
  $randomUserAgent: ["A browser user agent", () => pick(USER_AGENTS)],
  $randomProtocol: ["http or https", () => pick(["http", "https"])],
  $randomSemver: [
    "A version such as 2.4.1",
    () => `${int(0, 9)}.${int(0, 20)}.${int(0, 20)}`,
  ],
  // Names and jobs
  $randomFirstName: ["A first name", firstName],
  $randomLastName: ["A last name", lastName],
  $randomFullName: [
    "A first and last name",
    () => `${firstName()} ${lastName()}`,
  ],
  $randomNamePrefix: ["A prefix such as Dr.", () => pick(PREFIXES)],
  $randomNameSuffix: ["A suffix such as Jr.", () => pick(SUFFIXES)],
  $randomJobArea: ["A job area such as Security", () => pick(JOB_AREAS)],
  $randomJobDescriptor: [
    "A job descriptor such as Lead",
    () => pick(JOB_DESCRIPTORS),
  ],
  $randomJobType: ["A job type such as Engineer", () => pick(JOB_TYPES)],
  $randomJobTitle: [
    "A job title such as Lead Security Engineer",
    () => `${pick(JOB_DESCRIPTORS)} ${pick(JOB_AREAS)} ${pick(JOB_TYPES)}`,
  ],
  // Phone, address and location
  $randomPhoneNumber: [
    "A phone number such as 555-301-4821",
    () => `${digits(3)}-${digits(3)}-${digits(4)}`,
  ],
  $randomPhoneNumberExt: [
    "A phone number with a country code",
    () => `${int(1, 99)}-${digits(3)}-${digits(3)}-${digits(4)}`,
  ],
  $randomCity: ["A city name", () => pick(CITIES)],
  $randomStreetName: [
    "A street name",
    () => `${pick(STREETS)} ${pick(STREET_TYPES)}`,
  ],
  $randomStreetAddress: [
    "A street address",
    () => `${int(1, 9999)} ${pick(STREETS)} ${pick(STREET_TYPES)}`,
  ],
  $randomCountry: ["A country name", () => pick(COUNTRIES)[0]],
  $randomCountryCode: ["A two-letter country code", () => pick(COUNTRIES)[1]],
  $randomLatitude: ["A latitude", () => (Math.random() * 180 - 90).toFixed(4)],
  $randomLongitude: [
    "A longitude",
    () => (Math.random() * 360 - 180).toFixed(4),
  ],
  // Finance
  $randomBankAccount: ["An 8-digit bank account number", () => digits(8)],
  $randomBankAccountName: [
    "A bank account name",
    () =>
      pick([
        "Personal Loan",
        "Savings",
        "Checking",
        "Credit Card",
        "Investment",
      ]) + " Account",
  ],
  $randomCreditCardMask: ["The last 4 digits of a card", () => digits(4)],
  $randomBankAccountBic: [
    "A BIC (SWIFT) code",
    () =>
      `${alnum(4).toUpperCase().replace(/\d/g, "X")}${pick(COUNTRIES)[1]}${alnum(2).toUpperCase()}`,
  ],
  $randomBankAccountIban: [
    "An IBAN-shaped account number",
    () =>
      `${pick(COUNTRIES)[1]}${digits(2)}${alnum(4).toUpperCase()}${digits(14)}`,
  ],
  $randomTransactionType: [
    "deposit, withdrawal, payment or invoice",
    () => pick(TRANSACTION_TYPES),
  ],
  $randomCurrencyCode: [
    "A currency code such as EUR",
    () => pick(CURRENCIES)[0],
  ],
  $randomCurrencyName: ["A currency name", () => pick(CURRENCIES)[1]],
  $randomCurrencySymbol: ["A currency symbol", () => pick(CURRENCIES)[2]],
  $randomBitcoin: [
    "A Bitcoin-shaped address",
    () => `${pick(["1", "3"])}${alnum(33)}`,
  ],
  // Business
  $randomCompanyName: [
    "A company name",
    () => `${cap(domainWord())} ${pick(COMPANY_SUFFIXES)}`,
  ],
  $randomCompanySuffix: [
    "A company suffix such as LLC",
    () => pick(COMPANY_SUFFIXES),
  ],
  $randomBs: [
    "A business phrase",
    () => `${pick(BS_BUZZ)} ${pick(BS_ADJECTIVES)} ${pick(BS_NOUNS)}`,
  ],
  $randomBsAdjective: ["A business adjective", () => pick(BS_ADJECTIVES)],
  $randomBsBuzz: ["A business verb", () => pick(BS_BUZZ)],
  $randomBsNoun: ["A business noun", () => pick(BS_NOUNS)],
  $randomCatchPhrase: [
    "A catch phrase",
    () => `${cap(pick(BS_ADJECTIVES))} ${pick(ADJECTIVES)} ${pick(NOUNS)}`,
  ],
  // Databases
  $randomDatabaseColumn: ["A column name", () => pick(DB_COLUMNS)],
  $randomDatabaseType: ["A column type", () => pick(DB_TYPES)],
  $randomDatabaseCollation: ["A collation", () => pick(DB_COLLATIONS)],
  $randomDatabaseEngine: ["A database engine", () => pick(DB_ENGINES)],
  // Dates
  $randomDateFuture: ["A date in the next year", () => dateIn(1, 365)],
  $randomDatePast: ["A date in the past year", () => dateIn(-365, -1)],
  $randomDateRecent: ["A date in the past few days", () => dateIn(-3, -1)],
  $randomWeekday: ["A weekday", () => pick(WEEKDAYS)],
  $randomMonth: ["A month", () => pick(MONTHS)],
  // Domains, emails and user names
  $randomDomainName: ["A domain name", domainName],
  $randomDomainSuffix: [
    "A domain suffix such as com",
    () => pick(DOMAIN_SUFFIXES),
  ],
  $randomDomainWord: ["A word for a domain name", domainWord],
  $randomEmail: ["An email address", () => `${userName()}@${domainName()}`],
  $randomExampleEmail: [
    "An email address at example.com, .org or .net",
    () => `${userName()}@example.${pick(["com", "org", "net"])}`,
  ],
  $randomUserName: ["A user name", userName],
  $randomUrl: ["A URL", () => `${pick(["http", "https"])}://${domainName()}`],
  // Files and directories
  $randomFileName: ["A file name", fileName],
  $randomFileType: ["A file type such as image", () => fileType()[0]],
  $randomFileExt: ["A file extension", () => fileType()[1]],
  $randomCommonFileName: ["A file name", fileName],
  $randomCommonFileType: ["A file type such as image", () => fileType()[0]],
  $randomCommonFileExt: ["A file extension", () => fileType()[1]],
  $randomFilePath: ["A file path", () => `${pick(DIRECTORIES)}/${fileName()}`],
  $randomDirectoryPath: ["A directory path", () => pick(DIRECTORIES)],
  $randomMimeType: ["A MIME type", () => fileType()[2]],
  // Stores
  $randomPrice: [
    "A price such as 531.55",
    () => (int(100, 99999) / 100).toFixed(2),
  ],
  $randomProduct: ["A product such as Chair", () => pick(PRODUCTS)],
  $randomProductAdjective: [
    "A product adjective",
    () => pick(PRODUCT_ADJECTIVES),
  ],
  $randomProductMaterial: ["A product material", () => pick(MATERIALS)],
  $randomProductName: [
    "A product name such as Sleek Steel Chair",
    () => `${pick(PRODUCT_ADJECTIVES)} ${pick(MATERIALS)} ${pick(PRODUCTS)}`,
  ],
  $randomDepartment: ["A store department", () => pick(DEPARTMENTS)],
  // Grammar
  $randomNoun: ["A noun", () => pick(NOUNS)],
  $randomVerb: ["A verb", () => pick(VERBS)],
  $randomIngverb: ["A verb ending in -ing", () => pick(ING_VERBS)],
  $randomAdjective: ["An adjective", () => pick(ADJECTIVES)],
  $randomWord: ["A word", () => pick([...NOUNS, ...ADJECTIVES, ...VERBS])],
  $randomWords: [
    "A few words",
    () => times(int(2, 4), () => pick([...NOUNS, ...ADJECTIVES]), " "),
  ],
  $randomPhrase: [
    "A short phrase",
    () =>
      `${cap(pick(ING_VERBS))} the ${pick(ADJECTIVES)} ${pick(NOUNS)} won't do anything.`,
  ],
  // Lorem ipsum
  $randomLoremWord: ["A lorem ipsum word", loremWord],
  $randomLoremWords: ["Three lorem ipsum words", () => loremWords()],
  $randomLoremSentence: ["A lorem ipsum sentence", loremSentence],
  $randomLoremSentences: ["A few lorem ipsum sentences", loremSentences],
  $randomLoremParagraph: ["A lorem ipsum paragraph", loremParagraph],
  $randomLoremParagraphs: [
    "Three lorem ipsum paragraphs",
    () => times(3, loremParagraph, "\n"),
  ],
  $randomLoremText: ["A lorem ipsum sentence", loremSentence],
  $randomLoremSlug: [
    "Three lorem ipsum words joined by -",
    () => loremWords().replace(/ /g, "-"),
  ],
  $randomLoremLines: [
    "A few lorem ipsum lines",
    () => times(int(1, 5), loremSentence, "\n"),
  ],
};
