// What can and cannot be a brand name. Shared by both detectors, the alias learner and the worker,
// so "Everyone", "Them", "Based" and "Any Service Provider" are refused in one place.

import { PLACES } from "./places";

/** Names read out of a caption that are never a company, whatever the grammar around them. */
export const NOT_A_BRAND = new Set((
  "everyone everybody someone somebody anyone anybody nobody noone them they this that these those it its him her his hers he she you your yours yourself yourselves myself me us we our ours my mine their theirs " +
  "who whom whose what which when where why how all any some many most more much lots lot one ones two three both others other another each every else none nothingness " +
  "the a an and or but so as if then than also just not no yes yep yall now here there today tonight tomorrow yesterday soon always never ever still again " +
  "people person persons human humans friend friends bestie besties family families fam kid kids kiddos child children baby babies toddler mom moms mama mum dad dads daddy wife husband hubby spouse sister brother boyfriend girlfriend son daughter parents parent " +
  "team teams crew squad guys guy girls girl girlies boys boy men man women woman ladies folks dude client clients customer customers brand brands company companies business businesses agency agencies creator creators influencer influencers " +
  "sponsor sponsors partner partners partnership partnerships collab collabs collaborator collaborators ambassador ambassadors follower followers subscriber subscribers viewer viewers supporter supporters patron patrons community audience fans fan " +
  "photographer videographer stylist model models artist artists chef chefs designer designers director student students teacher teachers barista baristas host hosts guest guests builders builder " +
  "manufacturer manufacturers provider providers retailer retailers store stores shop shops vendor vendors seller sellers app apps website websites tool tools product products item items link links code codes video videos reel reels post posts story stories content channel account page " +
  "monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december spring summer fall autumn winter " +
  "based inspired level thanks thank happy excited obsessed love loving big huge small little new best amazing incredible special limited early late first last next such very really super only even " +
  "being having getting making working going using trying wearing shooting filming creating helping " +
  // the words of a disclosure, and the blanks in a caption template
  "ad ads anzeige werbung reklam reklame reklama reclame advertentie annonce annonse annons publicidad publicidade publi publicite pubblicita mainos kooperation samarbete samarbeid samarbejde samenwerking wspolpraca spoluprace sponsored sponsoring " +
  "afiliado afiliada afiliados afiliadas affilie affilies vos nos votre notre tous toutes customizable " +
  "brandname yourbrand yourbrandname companyname yourcompany username yourhandle yourname inserthere insertbrand brandhere example"
).split(/\s+/));

/** What a brand is filed under: lower case, letters and digits, accents taken off. "L'Oréal" is loreal, not "loral". */
export const nameKey = (s: string) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const key = nameKey;

// "any service provider", "their respective manufacturers", "the tools", "my sponsors"
const DETERMINER = /^(?:any|the|my|our|your|his|her|their|its|these|those|some|all|no|each|every|other|both|a|an|many|several|various|viewers|us|me|them)\b/i;
const GENERIC_NOUN = /^(?:service|vpn|internet|hosting|software|hardware|respective|own|official|original|third|party|local|favou?rite|lovely|amazing|wonderful|good|great|new|other|following|above|below|same|entire|whole|big|biggest|small|and|or|of|for|in|at|to|with|from|like|you|i|we|this|that|video|channel|content|chapter|source|media|names?|manufacturers?|makers?|providers?|compan(?:y|ies)|brands?|sponsors?|partners?|tools?|teams?|products?|links?|people|folks|friends?|guys|girls|boys|kids|family|viewers?|supporters?|patrons?|members?|creators?|communit(?:y|ies)|stores?|shops?|sellers?|vendors?|apps?|websites?|sites?|items?|businesses|business|clients?|artists?|authors?|owners?|developers?|publishers?|studios?|organi[sz]ations?|agenc(?:y|ies)|crew|staff|hosts?|guests?|builders?|players?)$/i;

/** Never the one paying: a school's bake sale, a joke. */
const NOBODY = /^(?:big\s+(?:pharma|oil|tech|tobacco|brother|sugar)|(?:the\s+)?(?:government|patriarchy|universe|devil|voices|algorithm)|[\w .'’-]*\b(?:(?:high|middle|elementary|primary|secondary|grammar|junior high)\s+school|kindergarten|preschool))$/i;
/** Common first names. A fellow creator is tagged the same way a company is, and "collab with hannah" is not a deal. */
const FIRST_NAMES = new Set((
  "aaron adam adele adrian aisha alana alejandra alejandro alex alexa alexander alexandra alexis alice alicia alina allison alyssa amanda amelia amina amira andrea andres andrew andy angela angie anita anna anne annie anthony antonio ariana ashley audrey barbara " +
  "becca becky benjamin bernadette beth bethany betty bianca bobby bonnie brad bradley brandon brenda brendan brent bret brett brian bridget brittany bruce bryan bryce caitlin callum cameron camila carla carlos carmen carol caroline casey cassandra catherine " +
  "cecilia chad charlotte chelsea cheryl chloe chris christian christina christine christopher cindy claire clara claudia colin colleen connor corey courtney craig cristina crystal curtis cynthia daniel daniela danielle danny darren dave david deborah debra " +
  "denise dennis derek diana diane diego dominic donna dorothy douglas dylan eddie eduardo edward eileen elaine eleanor elena eli elijah elise elizabeth ella ellen ellie emily emma eric erica erik erika erin esther ethan eugene eunice evan evelyn fatima felicia " +
  "felipe felix fernanda fernando fiona francesca francis francisco frank gabby gabriel gabriela gabriella gary george gerald gina giulia gloria gordon greg gregory gustavo hailey haley hannah hans harriet harry heather hector heidi helen henry holly howard ian " +
  "ibrahim irene isaac isabel isabella isabelle ivan jackie jacob jacqueline jake james jamie jana jane janet janice jared jasmine jason javier jay jean jeff jeffrey jenna jennifer jenny jeremy jerry jess jesse jessica jill jimmy joan joanna joao joe joel johanna " +
  "john johnny jon jonathan jorge jose joseph josh joshua joyce juan juana judith judy julia julian juliana julie julien justin karen karina karl karla kate katherine kathleen kathryn kathy katie katrina kayla keith kelly kelsey ken kenneth kenny kevin kim " +
  "kimberly kristen kristin kristina kyle lara larry laura lauren leah leo leonardo leslie liam linda lindsay lindsey lisa liz lori louis louise lucas lucia luciana lucy luis luke lydia lynn madeline madison maggie manuel marc marcela marcia marco marcos marcus " +
  "margaret maria mariam mariana marie marina mario marissa martha martin mary mateo matt matthew maureen max maya megan meghan melanie melinda melissa mia michael michelle miguel mike mila miranda mohamed mohammed molly monica muhammad nadia nancy naomi natalia " +
  "natalie natasha nathan nathaniel nicholas nick nicole nina noah noam noemi nora norma oliver olivia omar oscar pablo pamela patricia patrick paul paula pedro peter philip phillip phoebe priya rachel rafael ralph ramon randy raymond rebecca renata renee ricardo " +
  "richard rick ricky rita robert roberta roberto robin rodrigo roger ronald rosa rosie roxanne russell ruth ryan sabrina sally sam samantha samuel sandra sandy santiago sara sarah scott sean sebastian selena serena sergio seth shannon sharon shaun shawn sheila " +
  "shelby sherry shirley simon simone sofia sonia sophia sophie stacey stacy stephanie stephen steve steven stewart stuart susan suzanne sylvia tamara tammy tanya tara tatiana teresa terry tess tessa theresa thomas tiffany tim timothy tina todd tom tommy tony tracy travis " +
  "trevor tyler valentina valeria valerie vanessa veronica vicky victor victoria vincent virginia vivian wendy whitney william yasmin yolanda yusuf zach zachary zack zoe"
).split(" "));
/** "hannah", "tess.fit", "ruth_tidewell", "ianmakes", "Tom Tidewell": reads like a person rather than a company. */
export function isPerson(name: string): boolean {
  const s = String(name || "").replace(/^@/, "").replace(/\s*\(\?\)$/, "").trim(), part = s.split(/[\s._]+/).filter(Boolean), first = (part[0] || "").toLowerCase().replace(/\d+$/, "");
  if (FIRST_NAMES.has(first)) return part.length === 1 || (part.length <= 3 && !/^(?:co|coffee|cosmetics|beauty|skin|skincare|hair|home|foods?|kitchen|studios?|shop|store|brand|usa|uk|official|company|group|inc|labs?|jewel(?:ry|lery)|design|designs|clothing|apparel|and|&)$/i.test(part[part.length - 1]));
  const verb = s.toLowerCase().match(/^([a-z]{3,}?)(?:does|makes|draws|paints|writes|studies|journals|eats|cooks|bakes|travels|reads|lifts|runs|trains|moves|films|shoots|creates|plans|crafts|vlogs|talks|sings|dances)[a-z]*$/); return !!verb && FIRST_NAMES.has(verb[1]);
}
const FILLER = /^(?:shoppe|shop|store|merch|official|hello|the|team|get|try|join|my|its|iam|real|channel|studios?|substack|fyi|com|net|org|inc|co|tv|yt|hq|by|and|at|\d)+$/;
/**
 * Is this brand simply the creator's own name? "hellotidewell" is Tidewell's shop. What is left once the one name is taken out of the
 * other has to be filler: "brightcotidewell" is Brightco's link for Tidewell, and Coach is not the coach in somebody's handle.
 */
export function isOwnName(brand: string, creatorNames: (string | null | undefined)[]): boolean {
  const b = nameKey(brand); if (b.length < 5) return false;
  return creatorNames.map((n) => nameKey(n || "")).some((own) => {
    if (own.length < 5) return false;
    const [long, short] = own.length > b.length ? [own, b] : [b, own];
    return long === short || (long.includes(short) && FILLER.test(long.replace(short, "")));
  });
}
/** "Lincoln High School", "Ford Foundation", "Hyatt Memorial": the name belongs to something else. */
export const INSTITUTION = /^\s+(?:(?:senior\s+|junior\s+)?(?:high|middle|elementary|primary|grammar)\s+school|university|college|hospital|memorial|cemetery|county|township|public\s+library|foundation|museum)\b/i;
/** True when a captured name is ordinary language rather than a company. */
export function isNotABrand(name: string): boolean {
  const raw = String(name || "").replace(/\s*\(\?\)\s*$/, "").trim();
  if (!raw) return true;
  const k = key(raw);
  if (k.length < 2) return true;
  if (/^\d+$/.test(k)) return true;
  if (NOT_A_BRAND.has(k)) return true;
  if (/^[a-z]+n['’]t$/i.test(raw) || /^utm[\s_]/i.test(raw)) return true;                                    // "Couldn't", "utm term"
  if (NOBODY.test(raw) || /^\d+[\s-]?(?:years?|yrs?|months?|weeks?|days?)[\s-]?olds?\b/i.test(raw)) return true;
  const words = raw.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
  // every word is a pronoun, determiner or generic noun: "any vpn provider", "chapter original video source"
  if (words.length >= 2 && words.every((w) => NOT_A_BRAND.has(w) || GENERIC_NOUN.test(w) || DETERMINER.test(w))) return true;
  return false;
}

/** Single words that are real brands but also ordinary English: they need a handle, a hashtag or a
 *  partner tag behind them, never just the word near an ad disclosure. Extended at runtime by isWord(). */
export const COMMON_WORD_BRANDS = new Set((
  "ring aura cozy prime glow pure bloom halo luna nova mint honey sage dawn ember away target fellow notion ridge nothing factor shark ninja bear monarch gamma lovable native trade honor pair meter royal marks archive edge slate quest merit " +
  "universal tempo keeper level gleam highlights rocket chase discover capital visa united delta alaska spirit frontier apple orange blackberry amazon oracle indeed monday slack zoom loom linear raycast arc brave opera chime current dave empower acorns stash root lemonade hippo progressive general " +
  "dove tide gain cheer joy crest scope raid off glad coast dial olay secret degree suave axe old spice always venus bic post silk oatly chobani method native hers his hims ritual hum care thorne seed olly momentous element athletic greens huel ka chew magic spoon oats overnight factor hungry root sunday everyday " +
  "gap express guess free people reformation everlane madewell quince allbirds on brooks champion vans converse coach fossil swatch citizen kind clif rx one barebells legendary quest premier core power pocari body armor prime alani ghost celsius reign bang monster rockstar bubly spindrift liquid death " +
  "brilliant audible nebula babbel canva figma framer webflow replit cursor warp grammarly evernote todoist sunsama craft bear mem base camp hey superhuman spark missive front help scout crisp intercom drift gong clay apollo lusha hunter"
).split(/\s+/));

/** In COMMON_WORD_BRANDS or a dictionary, yet in a caption nearly always the company: read like any other known brand. */
export const RARELY_A_WORD = new Set((
  "google adobe canva notion audible etsy spotify microsoft hostinger babbel hims figma framer webflow replit grammarly evernote todoist sunsama nespresso samsung sephora airbnb uber lyft doordash instacart chipotle starbucks oatly chobani poshmark depop nintendo playstation xbox disney netflix hulu lego ikea walmart costco kroger wayfair fabletics athleta lululemon patagonia allbirds quince everlane madewell reformation birkenstock crocs olay neutrogena aveeno cerave clorox febreze swiffer pampers huggies gerber oura garmin fitbit peloton strava noom hellofresh allstate geico robinhood coinbase paypal venmo shopify squarespace wix godaddy mailchimp hubspot salesforce trello zapier dropbox"
).split(/\s+/));
/** Household names the alias list never learned, mostly because they are three letters long. Second-generation detectors only. */
export const HOUSEHOLD: Record<string, string> = {
  joindeleteme: "DeleteMe", jossmain: "Joss & Main", jossandmain: "Joss & Main", hm: "H&M", hp: "HP", lg: "LG", michaelsstores: "Michaels", jbl: "JBL", amd: "AMD", bmw: "BMW", kia: "Kia", gmc: "GMC", cvs: "CVS", rei: "REI", tcl: "TCL", aoc: "AOC", nyx: "NYX", opi: "OPI", dji: "DJI", hbo: "HBO", hbomax: "HBO Max", kfc: "KFC", nba: "NBA", nfl: "NFL", mlb: "MLB", espn: "ESPN",
  elfcosmetics: "e.l.f. Cosmetics", elfbeauty: "e.l.f. Cosmetics", cricut: "Cricut", jeep: "Jeep", audi: "Audi", subaru: "Subaru", acura: "Acura", chevrolet: "Chevrolet", chevy: "Chevrolet", hulu: "Hulu", citi: "Citi", cocacola: "Coca-Cola", oreo: "Oreo", arbys: "Arby's",
  popeyes: "Popeyes", asics: "ASICS", asos: "ASOS", loreal: "L'Oréal", lorealparis: "L'Oréal Paris", colgate: "Colgate", lysol: "Lysol", nestle: "Nestlé", kraft: "Kraft", heinz: "Heinz", kelloggs: "Kellogg's", doritos: "Doritos", cheetos: "Cheetos", fritos: "Fritos",
  skl: "Skillshare", redbull: "Red Bull", monsterenergy: "Monster Energy", costco: "Costco", wix: "Wix", callofduty: "Call of Duty", worldofwarships: "World of Warships", worldoftanks: "World of Tanks", riseofkingdoms: "Rise of Kingdoms", stateofsurvival: "State of Survival", bankofamerica: "Bank of America",
  n26: "N26", ouraring: "Oura", nivea: "Nivea", lidl: "Lidl", aldi: "Aldi", zara: "Zara", zalando: "Zalando", milka: "Milka", nutella: "Nutella", nescafe: "Nescafé", nespresso: "Nespresso", shiseido: "Shiseido", uniqlo: "UNIQLO", muji: "Muji",
  oatly: "Oatly", chobani: "Chobani", hims: "Hims", instacart: "Instacart", birkenstock: "Birkenstock", gerber: "Gerber", fitbit: "Fitbit", strava: "Strava", noom: "Noom", robinhood: "Robinhood", mailchimp: "Mailchimp", hubspot: "HubSpot", salesforce: "Salesforce", trello: "Trello",
  webflow: "Webflow", evernote: "Evernote", todoist: "Todoist", sunsama: "Sunsama", xbox: "Xbox", reformation: "Reformation", google: "Google", canva: "Canva", etsy: "Etsy", spotify: "Spotify", microsoft: "Microsoft", hostinger: "Hostinger", figma: "Figma", framer: "Framer", replit: "Replit",
  uber: "Uber", lyft: "Lyft", poshmark: "Poshmark", depop: "Depop", nintendo: "Nintendo", netflix: "Netflix", lego: "LEGO", walmart: "Walmart", kroger: "Kroger", fabletics: "Fabletics", athleta: "Athleta", quince: "Quince", crocs: "Crocs", olay: "Olay", neutrogena: "Neutrogena", aveeno: "Aveeno",
  clorox: "Clorox", febreze: "Febreze", swiffer: "Swiffer", pampers: "Pampers", huggies: "Huggies", oura: "Oura", allstate: "Allstate", geico: "GEICO", coinbase: "Coinbase", paypal: "PayPal", venmo: "Venmo", shopify: "Shopify", godaddy: "GoDaddy", zapier: "Zapier",
};
/** More names everyone knows, spelled the way the company spells them. Left out: any that is also an ordinary word, a place or a first name. */
for (const name of (
  "Epidemic Sound;Atlas Obscura;Storyblocks;Soundstripe;Barilla;Under Armour;Saucony;UGG;Steve Madden;Michael Kors;Kate Spade;Tory Burch;Tommy Hilfiger;Ralph Lauren;Lacoste;Hugo Boss;Gucci;Prada;Dior;Louis Vuitton;Burberry;Versace;Balenciaga;Fendi;Bvlgari;Tiffany & Co.;Swarovski;Rolex;Casio;Tissot;" +
  "Tag Heuer;Ray-Ban;Oakley;Zenni;Sunglass Hut;Savage X Fenty;American Eagle;Urban Outfitters;Anthropologie;PrettyLittleThing;Fashion Nova;Missguided;Primark;Princess Polly;Bloomingdale's;Neiman Marcus;Dillard's;JCPenney;TJ Maxx;Bath & Body Works;The Body Shop;Kiehl's;Estée Lauder;Lancôme;MAC Cosmetics;" +
  "Revlon;Too Faced;Benefit Cosmetics;Kosas;Charlotte Tilbury;Huda Beauty;Anastasia Beverly Hills;Morphe;ColourPop;COSRX;Beauty of Joseon;Biodance;Torriden;Some By Mi;Dr. Jart+;Paula's Choice;The Ordinary;Eucerin;Cetaphil;Sun Bum;Banana Boat;Coppertone;Pantene;Head & Shoulders;TRESemmé;Briogeo;Goldwell;" +
  "Schwarzkopf;Wella;Got2b;Dollar Shave Club;Sensodyne;Hismile;Waterpik;Tampax;Playtex;Honest Company;Graco;Chicco;UPPAbaby;Evenflo;Britax;Nanit;Similac;Enfamil;Kendamil;Fisher-Price;Mattel;Hasbro;Hot Wheels;Melissa & Doug;Crayola;Mountain Dew;Dr Pepper;Fanta;Powerade;Prime Hydration;C4 Energy;LaCroix;" +
  "Liquid Death;Pedialyte;Peet's Coffee;Keurig;Lavazza;Folgers;Maxwell House;Death Wish Coffee;Yoplait;Dannon;Oikos;Siggi's;Noosa;Hellmann's;Hidden Valley;Kikkoman;De Cecco;Rao's;Stouffer's;Hot Pockets;Lean Cuisine;DiGiorno;Totino's;General Mills;Nature Valley;Clif Bar;RXBAR;Built Bar;David Protein;" +
  "Premier Protein;Fairlife;Muscle Milk;Optimum Nutrition;Pringles;Tostitos;Takis;Cheez-It;Triscuit;Chips Ahoy;M&M's;Reese's;Hershey's;Kit Kat;Twix;Haribo;Sour Patch Kids;Ferrero Rocher;Lindt;Ghirardelli;Ben & Jerry's;Häagen-Dazs;Breyers;Dreyer's;Talenti;Halo Top;Burger King;Chick-fil-A;Pizza Hut;" +
  "Papa Johns;Little Caesars;Panera;Olive Garden;Applebee's;IHOP;Denny's;Jack in the Box;Five Guys;Shake Shack;In-N-Out;Whataburger;Raising Cane's;Wingstop;Buffalo Wild Wings;Panda Express;Dairy Queen;Krispy Kreme;Crumbl;Insomnia Cookies;Grubhub;Home Chef;EveryPlate;Misfits Market;Trader Joe's;Publix;" +
  "Safeway;Albertsons;Sam's Club;Crate & Barrel;Williams Sonoma;Castlery;Lovesac;Saatva;Tempur-Pedic;Sleep Number;Vitamix;Cuisinart;Le Creuset;Instant Pot;Crock-Pot;Hamilton Beach;Brita;Mrs. Meyer's;Seventh Generation;Grove Collaborative;Angel Soft;Cottonelle;Ziploc;Rubbermaid;Tupperware;Google Pixel;" +
  "Nokia;Panasonic;Sennheiser;SteelSeries;Nikon;Fujifilm;Leica;Polaroid;Kodak;Epson;AT&T;Boost Mobile;Cricket Wireless;Prime Video;Apple TV+;YouTube TV;MUBI;Activision;Fortnite;Genshin Impact;Volkswagen;Mercedes-Benz;Porsche;Tesla;Rivian;Land Rover;CarMax;Carvana;AutoTrader;Goodyear;Michelin;Pirelli;" +
  "United Airlines;American Airlines;JetBlue;Alaska Airlines;WestJet;British Airways;Lufthansa;Qatar Airways;Marriott;Hyatt;Best Western;Vrbo;Booking.com;Hotels.com;Priceline;Royal Caribbean;Norwegian Cruise Line;Six Flags;Great Wolf Lodge;Samsonite;Béis;Wells Fargo;Afterpay;Experian;H&R Block;" +
  "QuickBooks;Liberty Mutual;Aflac;Talkspace;Planet Fitness;Orangetheory;Alo Yoga;Buffbunny;Purina;Royal Canin;Blue Buffalo;The Farmer's Dog;Spot & Tango;Petco;BarkBox;Tidy Cats;Litter-Robot;PrettyLitter;Zyrtec;Claritin;Flonase;Advil;Motrin;Pepto Bismol;Nexium;Vicks;Emergen-C;Nature Made;Vital Proteins;" +
  "Bloom Nutrition;Vegamour;Function of Beauty;Le Labo;Jo Malone;Sol de Janeiro;Bogg Bag;Dagne Dover;Baggu;Mercari;The RealReal;Vinted;StockX;DSW;Zappos;Dick's Sporting Goods;Bass Pro Shops;Cabela's;L.L.Bean;Arc'teryx;Canada Goose;Moncler;Duolingo;Kelley Blue Book;Jollibee;Miele;GE Appliances;" +
  "Electrolux;De'Longhi;Philips Hue;iRobot;Roomba;Tineco;Traeger;Solo Stove;Ooni;Loblaws;Shoppers Drug Mart;Hudson's Bay;Telus;Koodo;Freedom Mobile;TD Bank;CIBC;Wealthsimple;SkipTheDishes;Swiss Chalet;McCain;Natrel;Joe Fresh;Sport Chek;HomeSense;Giant Tiger;Dollarama;London Drugs;Save-On-Foods;SeatGeek;" +
  "StreamYard;carVertical;PrizePicks;AliExpress;Banana Republic;Omaha Steaks;SupplyHouse;LTT Store;AeroPress;CyberGhost VPN;Armani Beauty;FlexiSpot;Joss & Main;State Farm;Kérastase;StreamElements;TurboTax;DraftKings;OpenPhone;AutoTempest;Capital One;BaubleBar;NYX Cosmetics;L'Occitane;BodyArmor;" +
  "Scrub Daddy;Nordstrom Rack;Meta Quest;Valentino Beauty;Old Spice;CleanMyMac;CoverGirl;DeltaHub;ShipStation;CableMod;Blue Apron;Adobe Express;Ground News;Stitch Fix;TripleTen;SimpliSafe;FoodSaver;FP Movement;SkinCeuticals;Proton VPN;ProtoArc;Prada Beauty;McDonald's;Dollar General;Milk Makeup;" +
  "KitchenAid;YesStyle;Arm & Hammer;Beyond Yoga;Dove Men+Care;ThreatLocker;Naked Nutrition;CarGurus;Caldera Lab;PetSmart;RoboForm;Five Below;American Express;MakerWorld;OBDeleven;Kendra Scott;ButcherBox;Haus Labs;Drunk Elephant;Adobe Acrobat;PCPartPicker;ZipRecruiter;Laird Superfood;Reign Storm;" +
  "Taco Bell;Bobbi Brown;Microsoft 365;Logitech G;ShoeDazzle;Baskin-Robbins;Perfect Bar;World Market;Simple Modern;True Botanicals;ClassPass;SwitchBot;First Aid Beauty;Shady Rays;PUBG Mobile;Urban Decay;Loop Earplugs;RhinoShield;ResortPass;Free People;Fiji Water;Jersey Mike's;Virgin Voyages;" +
  "Discount Tire;PopSockets;Main Event;Boll & Branch;Henson Shaving;Foot Locker;B&H Photo Video;ElevenLabs;Paper Mate;JetBrains;Balsam Hill;Paperless Post;LilySilk;Hawaiian Airlines;Hugging Face;SheaMoisture;Clé de Peau Beauté;Adobe Firefly;Assassin's Creed;ServiceNow;Sports Research;Blue Lizard;" +
  "Pure Leaf;Kylie Cosmetics;Burt's Bees;YSL Beauty;QuillBot;DeleteMe;Mint Mobile"
).split(";")) HOUSEHOLD[nameKey(name)] ??= name;
/** Real companies whose names are everyday words and that the alias list leaves out for that reason. Used only where the caption points at them. */
export const WORD_BRANDS: Record<string, string> = { ring: "Ring", gap: "Gap", purple: "Purple", hello: "Hello", method: "Method", aura: "Aura", keeps: "Keeps", honey: "Honey", dash: "Dash", bubble: "Bubble", caraway: "Caraway", thorne: "Thorne", current: "Current", cash: "Cash App", away: "Away", native: "Native", ridge: "Ridge", nectar: "Nectar", tide: "Tide", dawn: "Dawn", dove: "Dove", crest: "Crest", scope: "Scope", glad: "Glad", bounty: "Bounty", gain: "Gain", raid: "Raid", always: "Always", bliss: "Bliss", vans: "Vans", champion: "Champion", express: "Express", guess: "Guess", coach: "Coach", fossil: "Fossil", visa: "Visa", peacock: "Peacock", monster: "Monster Energy", converse: "Converse", celsius: "Celsius", puma: "Puma" };

let WORDS: Set<string> | null = null;
/** Caption slang and loan words that dictionaries lack. Kept short on purpose: anything here can never be read as a handle. */
const SLANG = new Set((
  "inspo matcha matchas vlog vlogs vlogging vlogger vlogmas asmr collab collabs unbox unboxed unboxing lowkey highkey bestie besties girlie girlies hehe haha hahaha yall soooo sooo journaling journalling bujo favs fav faves recs rec comp merch bday bff sesh deets " +
  "eyeshadow bronzer photobooth photodump filmmaking filmmaker thrifted grwm ootd ootn fyp foryou deco intro outro wishlist waitlist cortisol pilates imma gonna wanna gotta kinda sorta lemme gimme boho cyberdeck hearted jorts chokehold momma freakin sunnies learnings kawaii ungatekeeping " +
  "rewatching positivity xoxo glowy miso tamagotchi americano espresso cappuccino latte lattes barista baristas tbsp tsp mins hrs secs kdrama kdramas kpop anime ghibli skincare haircare bodycare selfcare makeup homebody homebodies cozycore gramcore coquette grandma nonna abuela " +
  "didn doesn don isn aren wasn weren couldn wouldn shouldn hasn haven hadn dont cant wont im ive id ill youre theyre thats whats lets its theres heres " +
  "youtube instagram tiktok pinterest facebook threads snapchat google iphone ipad macbook android wifi bluetooth app apps emoji emojis reel reels dm dms tbh imo btw lol lmao omg wtf smh rn irl diy pov faq " +
  "korea korean japan japanese seoul tokyo osaka kyoto singapore taiwan asian vietnam viet vegas york hollywood brooklyn manhattan toronto vancouver montreal canada canadian america american usa europe european italy italian paris london milan france french spain spanish mexico mexican " +
  "january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday christmas halloween thanksgiving easter hanukkah ramadan eid diwali valentine valentines summerween " +
  "todo todos para pero vous avec bien cuando cette dernier suis mais puedo esta puedes parte este estos gente como porque tambien también gracias merci danke grazie der die und das ein eine nicht les des une pas est sont que por con los las una del"
).split(/\s+/));

/** Give the detector a dictionary. Without one, only handles with a dot, underscore, digit or "official" in them are recognised. */
export function setVocabulary(words: Iterable<string>): number { WORDS = new Set(); for (const w of words) WORDS.add(String(w).toLowerCase()); return WORDS.size; }
export const hasVocabulary = () => !!WORDS;
/** Ordinary language? Handles plurals, possessives and simple inflections. */
export function isWord(token: string): boolean {
  const t = String(token || "").toLowerCase().replace(/[’']s$/, "").replace(/[^a-zà-ÿ]/g, "");
  if (t.length < 3) return true;
  if (SLANG.has(t) || NOT_A_BRAND.has(t) || PLACES.has(t)) return true;
  if (!WORDS) return true;                       // no dictionary loaded: never claim a word is a handle
  if (WORDS.has(t)) return true;
  for (const [re, sub] of [[/ies$/, "y"], [/es$/, ""], [/s$/, ""], [/ing$/, ""], [/ing$/, "e"], [/ed$/, ""], [/ed$/, "e"], [/er$/, ""], [/er$/, "e"], [/est$/, ""], [/ly$/, ""], [/y$/, ""], [/ier$/, "y"], [/iest$/, "y"]] as [RegExp, string][]) {
    if (re.test(t)) { const b = t.replace(re, sub); if (b.length >= 3 && (WORDS.has(b) || SLANG.has(b))) return true; }
  }
  if (/^(.{1,3})\1{2,}.?$/.test(t)) return true;                                                          // "yayayaya", "hahahaha"
  if (/(.)\1\1/.test(t)) { const once = t.replace(/(.)\1+/g, "$1"), twice = t.replace(/(.)\1\1+/g, "$1$1"); if (WORDS.has(once) || WORDS.has(twice) || SLANG.has(once)) return true; }   // "sooooo", "loooove"
  // un-, re-, pre-, non-, over-, under-, mini-, self- + word; and two plain words run together only when both are long enough to be deliberate prose ("homecooked")
  const pre = t.match(/^(?:un|re|pre|non|over|under|mini|self|semi|anti|co|de|mis|out|super|ultra|mega|micro)([a-z]{3,})$/); if (pre && WORDS.has(pre[1])) return true;
  return false;
}

/** Two dictionary words run together ("teddybear", "solarpanel"): a topic tag, unless something else says it is a name. */
export function isCompound(token: string): boolean {
  const t = String(token || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!WORDS || t.length < 6) return false;
  for (let i = 3; i <= t.length - 3; i++) if (WORDS.has(t.slice(0, i)) && WORDS.has(t.slice(i))) return true;
  return false;
}

/**
 * Which learned names are safe to use. The nightly job learns any name seen often enough, so a mistake that
 * repeats teaches itself: "Any Service Provider", "Everyone", "Gametime Download". Dropped here: ordinary
 * language, and a known brand with sentence words stuck to its end.
 */
export function cleanLearned(learned: Record<string, string>, isKnown: (k: string) => string | undefined, extendsName: RegExp): Record<string, string> {
  const out: Record<string, string> = {};
  const names = new Set(Object.values(learned).filter((v) => !/\s/.test(v) && !isNotABrand(v)).map(key));
  for (const [k, raw] of Object.entries(learned)) {
    const v = raw.replace(/[\s\-–—:|]+$/, "");
    if (isNotABrand(v) || /\bwww\w|\bsave \d/i.test(v)) continue;
    const w = v.split(/\s+/);
    if (w.length > 1) {
      const head = w[0], known = isKnown(key(head)) || (names.has(key(head)) ? head : undefined);
      if (known && !extendsName.test(w[1]) && !COMMON_WORD_BRANDS.has(head.toLowerCase())) continue;             // "Fanduel Football Season"
      if (known && w.length > 2 && /^(?:&|and)$/i.test(w[1])) continue;                                          // two sponsors read as one: "Esso & Molson Canadian"
      if (/^(?:0\d|join|download|exclusive|apologies|subscribe|follow|official)$/i.test(w[w.length - 1])) continue;
    }
    out[k] = v;
  }
  return out;
}

// ── the name a brand is filed under ────────────────────────────
const GUESS_MARK = /\s*\(\?\)\s*$/;
export const isGuess = (name: string | null | undefined) => GUESS_MARK.test(String(name || ""));
export const withoutGuess = (name: string) => String(name || "").replace(GUESS_MARK, "").trim();

/** Is the stored name only the found one with what web addresses and handles put round it? "Drinklmnt" for "LMNT", not "Geniuslink" for "Geni". */
const isAddressOf = (stored: string, found: string) => {
  const s = key(stored), f = key(found), at = s.indexOf(f); if (/\s/.test(stored) || f.length < 3 || at < 0) return false;
  return /^(?:|the|my|get|try|go|use|join|shop|buy|eat|drink|wear|visit|meet|hello|hey|we|with|team|official)$/.test(s.slice(0, at)) && /^(?:|com|co|io|ai|app|hq|shop|store|official|inc|usa|us|uk|ca|canada|eu|japan|global)$/.test(s.slice(at + f.length));
};

/** Which name to keep when a scan meets a brand that is already on file. Every scan used to overwrite it, so one unsure
 *  caption renamed LEGO to "LEGO (?)" for every creator it had openly paid, and took it off the leaderboard and PDFs. */
export function betterName(stored: string | null | undefined, found: string, canonical?: string): string {
  if (!stored || stored === found) return found;
  if (isGuess(found) !== isGuess(stored)) return isGuess(found) ? stored : found;
  if (isGuess(found)) return stored;
  if (key(stored) !== key(found)) return isAddressOf(stored, found) ? found : stored;      // "Drinklmnt" was read off a web address, "LMNT" was written by someone. Otherwise spelled by the brand's own site or by a person: "Feastables" for "Fstbls", "DuckDuckGo" where a caption says "Duck"
  if (canonical && withoutGuess(found) === canonical) return found;
  // "Epidemicsound" was read off a handle; "Epidemic Sound" was written by someone.
  return /\s/.test(stored) && /^\S{8,}$/.test(found) && !/[A-Z]/.test(found.slice(1)) ? stored : found;
}

/** "(?)" says how sure one creator's posts are, so it belongs to that creator's line and not to the brand. `rows` are
 *  that creator's own rows. A brand named outright in any High or Medium row of theirs is certain on their print. */
/** Ends the signal of a result whose brand is certain (a code, a gift) while a person still has to say whether it is who paid for the video. */
export const MARKED_PAID = "video marked as paid", isMarkedPaid = (signal: string | null | undefined) => String(signal || "").endsWith(MARKED_PAID);
export function ownGuesses(rows: { brand_id: string; signal_type?: string | null; confidence_label?: string | null; needs_review?: boolean | null; status?: string | null }[]): Set<string> {
  const sure = new Set<string>(), unsure = new Set<string>();
  for (const r of rows) {
    if (r.status === "confirmed") sure.add(r.brand_id);                                            // a person said so
    else if ((r.needs_review === true && !isMarkedPaid(r.signal_type)) || /brand guessed/i.test(String(r.signal_type || ""))) unsure.add(r.brand_id);
    else if (r.confidence_label !== "Low") sure.add(r.brand_id);
  }
  for (const id of sure) unsure.delete(id);
  return unsure;
}
export const nameFor = (stored: string, guessed: boolean) => (/^\(/.test(stored) ? stored : `${withoutGuess(stored)}${guessed ? " (?)" : ""}`);
