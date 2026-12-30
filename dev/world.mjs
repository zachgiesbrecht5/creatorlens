// Invented creators, brands and posts. Instagram text is written the way Instagram hands it to apps: with every "@" removed.
const plain = ["Slow morning, strong coffee", "Three ways to use up stale bread", "Sunday market haul", "What I would do differently", "Reading corner, finally finished", "Rain all week", "New recipe on the blog", "Outtakes from Friday"];
const fill = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ text: `${plain[(i + from) % plain.length]} ${i + from}` }));

export const instagram = {
  "demo.kitchen.sp": {
    id: "9001", name: "Demo Kitchen", bio: "Home cooking on a budget. collabs: hello@demokitchen.example", followers: 84000,
    posts: [
      { code: "KITCHENaa1", text: "Weeknight dinners just got easier. Thank you copperlaneware for sponsoring this post! Use code DEMO15. #ad #copperlanewarepartner" },
      { code: "KITCHENaa2", text: "Comment LINK and I will send you the recipe #ad" },
      { code: "KITCHENaa3", text: "Everything on this shelf is from my trip to the market, nothing sponsored" },
      { code: "KITCHENaa4", text: "Paid partnership with Lumenko. This lamp changed how my kitchen looks at night #lumenkopartner" },
      { code: "KITCHENaa5", text: "New drop day, my knives finally arrived. So good #ad" },
      { code: "KITCHENaa6", text: "The Tidewell pan, three months in. #tidewell #tidewellhome" },      // no words say so, but Meta's label does
      ...fill(254),                                                                  // 260 posts: a scan stops at 250
    ],
  },
  "demo.trail.sp": {
    id: "9002", name: "Demo Trail", bio: "Filmmaker, mostly outdoors", followers: 21000,
    posts: [
      { code: "TRAILaaa1", text: "Four days on the coast. Commissioned by northpiertourism, thank you for trusting me with this story" },
      { code: "TRAILaaa2", text: "Camera assistant: rowan.fields.demo. Colour: sable.demo. What a crew" },
      ...fill(38, 3),
    ],
  },
};
export const youtube = {
  demobenchsp: {
    id: "UCdemobenchsp0000000000x", name: "Demo Bench", bio: "Tools and small builds", subscribers: 51000,
    videos: [
      { title: "I built a folding desk", text: "This video is sponsored by Brightledger. Get 10% off your first year: https://brightledger.example/demo\n\nTools I used:\nhttps://amzn.to/demo1", paid: true },
      { title: "Ten jigs in one day", text: "Thanks for watching!\n\nMusic: Slow Tide by Harbour Lane", paid: false },
      { title: "The quiet compressor", text: "Links and plans below.", paid: true },                  // YouTube says it is paid, the text does not say by whom
      { title: "A better bench light", text: "The lamp above my bench, 20% off with code DEMO20: https://lumenko.com/demo", paid: true },      // a code from Lumenko, and somebody paid: perhaps Lumenko, perhaps not
      ...Array.from({ length: 56 }, (_, i) => ({ title: `Shop notes ${i + 1}`, text: "Plans are on my site.", paid: false })),
    ],
  },
};
/** The websites that answer, and the title each one shows. Every other address is unreachable. */
export const sites = { "copperlaneware.com": "Copperlane", "lumenko.com": "Lumenko", "brightledger.example": "Brightledger" };
/** What Meta's paid-partnership library lists. */
export const labels = { "demo.kitchen.sp": [{ code: "KITCHENaa6", at: "2026-12-15", partner: "tidewellhome", name: "Tidewell" }] };
