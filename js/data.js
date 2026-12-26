/* AUTOLAXY content data: categories, levels, jobs, career roadmaps, CV keywords, challenges.
   Courses are not here: admins create them in admin.html. Roadmap steps link to a published course with a matching title. */
window.AX = window.AX || {};

AX.categories = [
  "Automotive Fundamentals","Vehicle Architecture","Electrical & Electronics","Embedded Systems",
  "Communication Networks","ADAS","Autonomous Driving","Functional Safety","AUTOSAR",
  "Powertrain","Electric Vehicles","Automotive Software","Testing & Validation","Diagnostics"
];

/* Courses are created in the admin area (admin.html) and loaded from the server by app.js. */
AX.courses = [];

AX.levels = {
  Beginner:"No previous automotive knowledge required.",
  Intermediate:"Basic engineering knowledge.",
  Advanced:"Professional automotive engineering topics."
};

/* News articles come from the server (/api/news): written in the admin site, sent by automation tools or imported
   from feeds.  */
AX.news = [];

/* Job listings: none yet (the invented samples were removed). One listing:
   { id, title, company, country, city, remote, type: Full-time|Internship|Graduate, level: Entry|Mid|Senior, spec, skills:[…] } */
AX.jobs = [];

/* Career paths: target roles with a step-by-step roadmap tied to courses. */
AX.roles = [
  { id:"adas-se", title:"ADAS System Engineer", needs:["ADAS","Sensor fusion","System architecture","ISO 26262","Testing"],
    steps:[["Automotive Fundamentals","fundamentals"],["Vehicle Electrical Architecture","vehicle-architecture"],["ADAS Fundamentals","adas"],["Requirements Engineering","software"],["ISO 26262","iso26262"],["System Validation","testing"]] },
  { id:"embedded", title:"Automotive Embedded Software Engineer", needs:["C","Embedded C","CAN","AUTOSAR","RTOS"],
    steps:[["Automotive Fundamentals","fundamentals"],["Automotive Electrical Systems","electrical"],["Embedded Systems","embedded"],["CAN, LIN & Ethernet","can-networks"],["AUTOSAR","autosar"],["Software Development Process","software"]] },
  { id:"validation", title:"Automotive Validation Engineer", needs:["Testing","HIL","CANoe","Diagnostics","Python"],
    steps:[["Automotive Fundamentals","fundamentals"],["CAN, LIN & Ethernet","can-networks"],["Diagnostics (UDS, OBD-II)","diagnostics"],["Testing Fundamentals","testing"],["Software Development Process","software"]] },
  { id:"can", title:"CAN Network Engineer", needs:["CAN","LIN","CAN FD","CANoe","Diagnostics"],
    steps:[["Automotive Fundamentals","fundamentals"],["Vehicle Architecture","vehicle-architecture"],["CAN, LIN & Ethernet","can-networks"],["Diagnostics (UDS, OBD-II)","diagnostics"],["Testing Fundamentals","testing"]] },
  { id:"autosar", title:"AUTOSAR Engineer", needs:["AUTOSAR","Embedded C","RTE","CAN"],
    steps:[["Automotive Fundamentals","fundamentals"],["Embedded Systems","embedded"],["CAN, LIN & Ethernet","can-networks"],["AUTOSAR","autosar"],["Functional Safety","iso26262"]] },
  { id:"ev", title:"EV Battery Engineer", needs:["EV","Battery management","BMS","High voltage","Powertrain"],
    steps:[["Automotive Fundamentals","fundamentals"],["Powertrain","powertrain"],["Automotive Electrical Systems","electrical"],["EV & Battery Management","ev"],["Functional Safety","iso26262"]] },
  { id:"fusa", title:"Functional Safety Engineer", needs:["ISO 26262","Functional safety","FMEA","HARA","System architecture"],
    steps:[["Automotive Fundamentals","fundamentals"],["Vehicle Architecture","vehicle-architecture"],["Functional Safety — ISO 26262","iso26262"],["Software Development Process","software"],["Testing Fundamentals","testing"]] }
];

/* Keywords recognised by the CV analyser. */
AX.skillKeywords = {
  "C":/\bC\b(?![+#])|embedded c/i, "C++":/c\+\+/i, "Python":/python/i, "MATLAB":/matlab|simulink/i,
  "Embedded C":/embedded c|microcontroller|firmware/i, "RTOS":/rtos|freertos|osek/i,
  "CAN":/\bcan\b|can bus|controller area network/i, "LIN":/\blin\b/i, "CAN FD":/can[\s-]?fd/i,
  "Automotive Ethernet":/automotive ethernet|some\/ip|doip|100base-t1/i, "CANoe":/canoe|canalyzer|vector/i,
  "AUTOSAR":/autosar/i, "RTE":/\brte\b/i, "ISO 26262":/26262/, "Functional safety":/functional safety|asil/i,
  "FMEA":/fmea|fmeda/i, "HARA":/hara|hazard analysis/i, "ADAS":/adas|driver assistance/i,
  "Sensor fusion":/sensor fusion/i, "Camera":/camera|computer vision|opencv/i, "Radar":/radar/i,
  "Perception":/perception|object detection/i, "UDS":/\buds\b|14229/i, "OBD-II":/obd/i,
  "Diagnostics":/diagnos/i, "Testing":/test|validation|verification/i, "HIL":/\bhil\b|hardware.in.the.loop|dspace/i,
  "EV":/electric vehicle|\bev\b|xev/i, "Battery management":/battery|bms/i, "High voltage":/high.voltage/i,
  "Powertrain":/powertrain|\bengines?\b|combustion|transmission|drivetrain/i, "Automotive SPICE":/spice|aspice/i, "Git":/\bgit\b|gitlab|github/i,
  "Cybersecurity":/cyber|security/i, "System architecture":/architecture|sysml|systems engineering/i,
  "E/E architecture":/e\/e|electrical architecture/i, "CAD":/catia|solidworks|\bcad\b|nx\b/i
};

AX.challenges = [];   // written in the admin site (server/challenges.py), filled from /api/challenges

/* Simulators: filled from the server (/api/sims; the admin site from /api/admin/sims). They are edited in the admin
   site; the built-in ones start from server/sims_seed.json (server/sims.py). */
AX.sims = [];
