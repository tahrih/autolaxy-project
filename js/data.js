/* AUTOLAXY content data: categories, levels, news, jobs, career roadmaps, CV keywords, challenges, pricing.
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

/* Sample news. Not real reporting: generic stories that show how the section works. */
AX.news = [
  { id:"n1", cat:"Software Defined Vehicles", date:"2026-12-10", title:"Why zonal architectures are replacing dozens of ECUs",
    summary:"Carmakers are grouping functions by location in the car rather than by domain, cutting wiring weight and enabling central computing.",
    body:"Zonal E/E architectures connect sensors and actuators to a handful of zone controllers placed around the vehicle. The zone controllers forward data over Automotive Ethernet to one or two central computers that run most vehicle functions. Benefits include shorter wiring harnesses, fewer ECU variants and the ability to update features over the air. Challenges include real-time guarantees, functional safety of shared hardware and the migration of existing software. Engineers with networking, AUTOSAR Adaptive and safety experience are in high demand for these programmes." },
  { id:"n2", cat:"Electric Vehicles", date:"2026-12-08", title:"Sodium-ion cells: what they mean for entry-level EVs",
    summary:"Sodium-ion batteries trade some energy density for lower cost and better cold-weather behaviour.",
    body:"Sodium-ion cells use abundant materials and avoid lithium, cobalt and nickel. Their energy density is lower than modern lithium-ion chemistries, which makes them a candidate for small city cars and stationary storage rather than long-range vehicles. They keep more capacity in the cold and can be stored at zero volts, which simplifies logistics. Battery management systems need new cell models because the voltage curve differs from lithium iron phosphate." },
  { id:"n3", cat:"ADAS", date:"2026-12-05", title:"4D imaging radar explained",
    summary:"Adding elevation measurement lets radar separate a bridge from a stopped vehicle underneath it.",
    body:"Classic automotive radar measures range, speed and horizontal angle. 4D imaging radar adds elevation, producing a sparse point cloud similar to a low-resolution lidar. This helps distinguish overhead structures from obstacles on the road and improves object classification in bad weather where cameras struggle. Sensor fusion software must handle many more detections per cycle, which pushes processing to central ADAS computers." },
  { id:"n4", cat:"Automotive Software", date:"2026-12-02", title:"Over-the-air updates: how a car updates safely",
    summary:"A/B partitions, signed packages and rollback make OTA updates safe for vehicle ECUs.",
    body:"Over-the-air updates download a signed software package, verify its signature, and install it into an inactive memory partition while the car keeps working. After the next ignition cycle the ECU switches to the new partition and reports success. If anything fails, it rolls back. Regulations such as UN R156 require manufacturers to run a certified software update management system." },
  { id:"n5", cat:"Regulations", date:"2026-11-28", title:"Cybersecurity rules now apply to every new vehicle",
    summary:"UN R155 requires a certified cybersecurity management system across the whole vehicle lifecycle.",
    body:"UN Regulation 155 requires manufacturers to identify cyber threats, apply mitigations, monitor attacks in the field and respond to incidents. The engineering side is described in ISO/SAE 21434, which defines threat analysis and risk assessment (TARA). This has created many new roles for automotive cybersecurity engineers in OEMs and suppliers." },
  { id:"n6", cat:"Autonomous Driving", date:"2026-11-25", title:"Level 3 vs Level 4: what is the real difference?",
    summary:"At Level 3 the driver must take over when asked; at Level 4 the car handles fallback itself within its domain.",
    body:"SAE J3016 defines six levels of driving automation. At Level 3 the system drives in specific conditions but the driver must be ready to take over when requested. At Level 4 the vehicle must reach a safe state on its own if something goes wrong, within its operational design domain (ODD). The difference has major consequences for redundancy in steering, braking, power supply and computing." },
  { id:"n7", cat:"Artificial Intelligence", date:"2026-11-20", title:"How AI is changing automotive testing",
    summary:"Generative models create rare driving scenarios that are hard to find on real roads.",
    body:"Validating ADAS requires millions of kilometres of driving data, yet dangerous edge cases are rare. Teams now use simulation and generative AI to create variations of critical scenarios: a child stepping out between parked cars, glare at sunset, unusual road markings. Scenario description formats such as ASAM OpenSCENARIO help exchange these tests between tools." },
  { id:"n8", cat:"Industry Innovations", date:"2026-11-15", title:"Steer-by-wire: removing the steering column",
    summary:"Without a mechanical link, steering needs full redundancy — and opens up new cabin designs.",
    body:"Steer-by-wire replaces the mechanical steering column with sensors, ECUs and actuators. Redundant power supplies, communication paths and controllers are required to meet ASIL D. Benefits include flexible cabin layouts, variable steering ratios and easier integration with automated driving." }
];

/* Fictional sample job listings. */
AX.jobs = [
  { id:"j1", title:"Automotive Embedded Software Engineer", company:"Voltera Systems (sample)", country:"Germany", city:"Stuttgart", remote:false, type:"Full-time", level:"Entry", spec:"Embedded Software", skills:["C","Embedded C","AUTOSAR","CAN"] },
  { id:"j2", title:"ADAS Validation Engineer", company:"SensoDrive (sample)", country:"France", city:"Paris", remote:false, type:"Full-time", level:"Mid", spec:"ADAS", skills:["ADAS","Testing","Python","CANoe"] },
  { id:"j3", title:"CAN Network Engineer", company:"Netcar Engineering (sample)", country:"Morocco", city:"Casablanca", remote:false, type:"Full-time", level:"Entry", spec:"Networks", skills:["CAN","LIN","CANoe","Diagnostics"] },
  { id:"j4", title:"Functional Safety Engineer (ISO 26262)", company:"SafeMotion (sample)", country:"Germany", city:"Munich", remote:true, type:"Full-time", level:"Senior", spec:"Functional Safety", skills:["ISO 26262","Functional safety","FMEA","HARA"] },
  { id:"j5", title:"AUTOSAR Classic Developer", company:"Corestack Automotive (sample)", country:"India", city:"Bengaluru", remote:false, type:"Full-time", level:"Mid", spec:"AUTOSAR", skills:["AUTOSAR","Embedded C","RTE","CAN"] },
  { id:"j6", title:"EV Battery Systems Engineer", company:"Cellpath Mobility (sample)", country:"United States", city:"Detroit", remote:false, type:"Full-time", level:"Mid", spec:"Electric Vehicles", skills:["EV","Battery management","BMS","High voltage"] },
  { id:"j7", title:"Diagnostics Engineer (UDS)", company:"Tracecode (sample)", country:"United Kingdom", city:"Coventry", remote:true, type:"Full-time", level:"Entry", spec:"Diagnostics", skills:["UDS","OBD-II","Diagnostics","CAN"] },
  { id:"j8", title:"Automotive Cybersecurity Engineer", company:"Shieldline (sample)", country:"Canada", city:"Toronto", remote:true, type:"Full-time", level:"Mid", spec:"Cybersecurity", skills:["Cybersecurity","ISO 21434","CAN","Automotive Ethernet"] },
  { id:"j9", title:"Graduate Programme — Vehicle Systems", company:"Northgate Motors (sample)", country:"United Kingdom", city:"Birmingham", remote:false, type:"Graduate", level:"Entry", spec:"System Engineering", skills:["Vehicle systems","Automotive basics","E/E architecture"] },
  { id:"j10", title:"Internship — HIL Test Automation", company:"Benchworks (sample)", country:"Germany", city:"Wolfsburg", remote:false, type:"Internship", level:"Entry", spec:"Testing", skills:["Python","Testing","HIL"] },
  { id:"j11", title:"Vehicle System Architect", company:"Axion Auto (sample)", country:"Japan", city:"Nagoya", remote:false, type:"Full-time", level:"Senior", spec:"System Engineering", skills:["E/E architecture","System architecture","Automotive Ethernet","ISO 26262"] },
  { id:"j12", title:"Mechanical Design Engineer — Chassis", company:"Framewise (sample)", country:"China", city:"Shanghai", remote:false, type:"Full-time", level:"Mid", spec:"Mechanical", skills:["CAD","Chassis","Vehicle systems"] },
  { id:"j13", title:"Automotive Project Manager", company:"Leadlane (sample)", country:"France", city:"Lyon", remote:true, type:"Full-time", level:"Senior", spec:"Project Management", skills:["Automotive SPICE","Vehicle systems"] },
  { id:"j14", title:"Internship — Automotive Software", company:"Atlas Auto Tech (sample)", country:"Morocco", city:"Tangier", remote:false, type:"Internship", level:"Entry", spec:"Embedded Software", skills:["C","Python","Git"] },
  { id:"j15", title:"Perception Engineer (Camera)", company:"Opticore (sample)", country:"United States", city:"Remote", remote:true, type:"Full-time", level:"Mid", spec:"ADAS", skills:["ADAS","Camera","Python","C++","Perception"] },
  { id:"j16", title:"Junior Validation Engineer — Powertrain", company:"Torquelab (sample)", country:"India", city:"Pune", remote:false, type:"Full-time", level:"Entry", spec:"Testing", skills:["Powertrain","Testing","CANoe"] }
];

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

AX.challenges = [
  { id:"can-dec", title:"CAN Communication Challenge", month:"December 2026", minutes:4, icon:"🛰️",
    questions:[
      { q:"Two nodes send IDs 0x2A0 and 0x1F5 at the same time. Who wins?", options:["0x2A0","0x1F5","Both collide and are lost","The one that started first"], a:1 },
      { q:"What is the termination resistance at each end of a high-speed CAN bus?", options:["60 Ω","120 Ω","1 kΩ","10 Ω"], a:1 },
      { q:"Which field lets a sender know at least one node received the frame?", options:["CRC","DLC","ACK","SOF"], a:2 },
      { q:"Raw 0x0C80 with factor 0.25 equals…", options:["800","3200","640","200"], a:0 },
      { q:"A node in Error Passive has a TEC above…", options:["31","127","255","511"], a:1 }
    ]},
  { id:"elec-quiz", title:"Automotive Electronics Quiz", month:"December 2026", minutes:4, icon:"⚡",
    questions:[
      { q:"Typical low-voltage power net of a passenger car?", options:["5 V","12 V","230 V","400 V"], a:1 },
      { q:"Which part protects a circuit from overcurrent?", options:["Relay","Fuse","Capacitor","Diode"], a:1 },
      { q:"What does an ECU's watchdog do?", options:["Detects hung software and resets the MCU","Measures temperature","Encrypts messages","Controls the horn"], a:0 },
      { q:"Which network suits a window-lift motor best?", options:["Automotive Ethernet","LIN","FlexRay","MOST"], a:1 },
      { q:"Why is CAN differential?", options:["To save copper","For robustness against noise","To double speed","For wireless use"], a:1 }
    ]},
  { id:"adas-comp", title:"ADAS Knowledge Competition", month:"December 2026", minutes:4, icon:"📡",
    questions:[
      { q:"Which sensor measures relative speed directly using the Doppler effect?", options:["Camera","Radar","Ultrasonic","GPS"], a:1 },
      { q:"AEB stands for…", options:["Automatic Emergency Braking","Advanced Engine Booster","Active Electronic Body","Adaptive Energy Battery"], a:0 },
      { q:"At SAE Level 2, who monitors the driving environment?", options:["The system","The driver","Nobody","The OEM"], a:1 },
      { q:"Combining camera and radar objects is called…", options:["Sensor fusion","Flashing","Arbitration","Gateway routing"], a:0 },
      { q:"ODD stands for…", options:["Optical Distance Detector","Operational Design Domain","On-board Diagnostic Device","Open Driving Data"], a:1 }
    ]},
  { id:"ev-arch", title:"EV Architecture Challenge", month:"December 2026", minutes:4, icon:"🔋",
    questions:[
      { q:"What does the BMS estimate as 'SoC'?", options:["State of Charge","System on Chip","Speed of Car","Safety of Cell"], a:0 },
      { q:"Recovering energy when slowing down is called…", options:["Regenerative braking","Engine braking","Trickle charging","Load shedding"], a:0 },
      { q:"Which component converts DC battery power to AC for the motor?", options:["DC/DC converter","Inverter","On-board charger","Contactor"], a:1 },
      { q:"Why does EV range drop in winter?", options:["Tyres are larger","Cabin/battery heating and slower chemistry","Lower speed limits","The motor gets heavier"], a:1 },
      { q:"Aerodynamic drag power grows with speed to the power of…", options:["1","2","3","4"], a:2 }
    ]}
];

/* Fictional leaderboard opponents. */
AX.leaders = [
  ["Yasmine_ECU",420],["bitstuffer",395],["Kenji.adas",380],["lin_master",355],["Amira.EV",340],
  ["torque_tom",310],["CANdace",290],["sae_level5",260],["volt_vera",230],["diag_dan",205]
];

AX.forumCategories = ["Automotive Electronics","ADAS & Autonomous Driving","Embedded Systems","Electric Vehicles","Automotive Software","Career Advice","Technical Problems"];

AX.seedThreads = [
  { id:"t1", cat:"Career Advice", title:"Electrical engineering graduate — how do I get into ADAS?", author:"nour_ee", votes:14, date:"2026-12-09",
    body:"I finished my EE degree this year. I know C and MATLAB and did a small CAN project. Which skills should I focus on to land an ADAS validation job?",
    replies:[
      { author:"Kenji.adas", body:"Validation teams love people who can automate tests. Learn Python, get comfortable with CANoe or similar tools, and understand the basics of radar and camera sensors. The ADAS and Testing courses here are a good start.", votes:9, accepted:true },
      { author:"lin_master", body:"Also read about ISO 26262 at a high level. Interviewers often ask what an ASIL is.", votes:4 }
    ]},
  { id:"t2", cat:"Technical Problems", title:"CAN bus reads nothing — oscilloscope shows a flat line", author:"bitstuffer", votes:8, date:"2026-12-06",
    body:"Bench setup with two ECUs. CAN_H and CAN_L both sit at about 2.5 V and nothing is transmitted. What should I check first?",
    replies:[
      { author:"CANdace", body:"Measure the resistance between CAN_H and CAN_L with power off: you should see about 60 Ω (two 120 Ω terminators in parallel). Also check that both ECUs use the same bit rate and that at least one other node is there to ACK.", votes:7, accepted:true }
    ]},
  { id:"t3", cat:"Electric Vehicles", title:"How does a BMS estimate state of charge?", author:"Amira.EV", votes:6, date:"2026-12-01",
    body:"Is it just measuring voltage? Our lab cells show a very flat voltage curve in the middle.",
    replies:[
      { author:"volt_vera", body:"Voltage alone is not enough for flat chemistries like LFP. Most BMSs combine coulomb counting (integrating current) with a model-based estimator such as an extended Kalman filter, and recalibrate at full charge or after long rest.", votes:5 }
    ]},
  { id:"t4", cat:"Automotive Software", title:"Is AUTOSAR still worth learning with SDVs coming?", author:"torque_tom", votes:5, date:"2026-11-27",
    body:"Everyone talks about central computers and Linux. Will Classic AUTOSAR disappear?",
    replies:[
      { author:"sae_level5", body:"Not soon. Zone controllers and safety-critical ECUs still run Classic AUTOSAR, and central computers often use Adaptive AUTOSAR. Knowing both is a strong combination.", votes:6 }
    ]}
];

AX.pricing = [
  { id:"free", name:"Free", price:0, blurb:"Start learning with the essentials.", features:["Basic courses","Quizzes","Automotive news","Basic simulators","Community","Job portal","AI assistant: 10 questions a day"] },
  { id:"premium", name:"Premium", price:9.99, blurb:"The full learning experience.", features:["Everything in Free","All advanced courses","All certificates","Advanced simulators","Unlimited AI assistant","Full CV analyser"] },
  { id:"pro", name:"Professional", price:19.99, blurb:"For career changers and professionals.", features:["Everything in Premium","Advanced career roadmaps","Job matching priority","Downloadable reports","Early access to new simulators"] }
];

AX.comparison = [
  ["Basic courses","✓","✓"],["Advanced courses","Limited","✓"],["Quizzes","✓","✓"],["Certificates","Selected","✓"],
  ["Automotive news","✓","✓"],["Basic simulators","✓","✓"],["Advanced simulators","—","✓"],["Community","✓","✓"],
  ["AI CV Analyzer","Limited","✓"],["AI Learning Assistant","Limited","✓"],["Career Roadmap","Basic","Advanced"],["Job portal","✓","✓"]
];

/* Simulators (shown on the Simulators page; names also used by the admin dashboard). */
AX.sims = [
  { id:"can", icon:"🛰️", title:"CAN Bus Simulator", free:true, desc:"Create CAN messages, set IDs, signals and cycle times, watch arbitration, and inject failures." },
  { id:"ev", icon:"🔋", title:"Electric Vehicle Simulator", free:true, desc:"See how speed, temperature and climate control change energy use and range." },
  { id:"diag", icon:"🩺", title:"Automotive Diagnostics", free:false, desc:"Talk UDS to an engine ECU: sessions, security access, DTCs and fault injection." },
  { id:"gateway", icon:"🔗", title:"ECU Communication", free:true, desc:"Route signals between a powertrain and a body CAN through a gateway without overloading the slow bus." },
  { id:"arch", icon:"🧩", title:"Vehicle Architecture", free:true, desc:"Compare distributed, domain and zonal E/E architectures: ECUs, wiring and the cost of new features." },
  { id:"fusa", icon:"🛡️", title:"Functional Safety", free:true, desc:"Rate hazards to get an ASIL, then add safety mechanisms until every steering fault reaches a safe state." },
  { id:"adas", icon:"📡", title:"ADAS Simulator", free:false, desc:"Radar, camera, sensor fusion, ACC and AEB in five scenarios and five weather conditions." },
  { id:"autosar", icon:"🏗️", title:"AUTOSAR Simulator", free:false, desc:"Connect SWC ports, generate the RTE and schedule runnables on OS tasks." }
];
