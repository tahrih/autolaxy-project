/* The 14 courses that used to be built into AUTOLAXY. NOT loaded by the site: kept only so
   their text can be copied into courses made in the admin area. Safe to delete. */
window.AX = window.AX || {};
AX.courses = [
{
  id:"fundamentals", title:"Introduction to Automotive Engineering", category:"Automotive Fundamentals",
  level:"Beginner", premium:false, hours:3, icon:"🚗",
  skills:["Vehicle systems","Automotive basics"],
  desc:"What a modern vehicle is made of, how its main systems work together, and how the industry builds them.",
  chapters:[
    { title:"The modern vehicle",
      lessons:[
        { title:"Main vehicle systems", html:`
<p>A modern car is a set of systems that work together. Engineers usually group them into a few domains:</p>
<ul>
<li><b>Powertrain</b> — makes and delivers the driving force: engine or electric motor, transmission, driveshafts.</li>
<li><b>Chassis</b> — carries and controls the car: suspension, steering, brakes, wheels and tyres.</li>
<li><b>Body</b> — the structure and comfort functions: doors, seats, lights, wipers, climate control.</li>
<li><b>Electrical &amp; electronics (E/E)</b> — the battery, wiring harness and the control units (ECUs) that run almost every function.</li>
<li><b>Infotainment &amp; connectivity</b> — displays, audio, navigation, phone and cloud connection.</li>
<li><b>ADAS &amp; safety</b> — airbags, ABS, stability control and driver-assistance features like adaptive cruise control.</li>
</ul>
<h3>Why it matters</h3>
<p>Almost every job in the industry belongs to one or more of these domains. A brake-system engineer and an infotainment software developer work on the same car but need very different skills.</p>` },
        { title:"From mechanics to software", html:`
<p>In the 1970s a car had almost no electronics. Today a premium vehicle can have more than <b>100 ECUs</b> (Electronic Control Units) and over <b>100 million lines of code</b>.</p>
<h3>What changed</h3>
<ul>
<li>Emission rules pushed engine control from carburettors to electronic fuel injection.</li>
<li>Safety rules brought ABS, airbags and electronic stability control.</li>
<li>Customers asked for comfort, connectivity and driver assistance.</li>
</ul>
<h3>The Software-Defined Vehicle (SDV)</h3>
<p>The newest trend is to move functions from many small ECUs into a few powerful central computers. Features can then be updated <b>over the air</b>, like a smartphone. This is why software, networking and cybersecurity skills are now in high demand.</p>` }
      ],
      quiz:[
        { q:"Which domain contains the suspension, steering and brakes?", options:["Body","Chassis","Powertrain","Infotainment"], a:1, why:"The chassis carries and controls the vehicle." },
        { q:"What does ECU stand for?", options:["Engine Cooling Unit","Electronic Control Unit","Electric Charging Unit","External Communication Unit"], a:1, why:"An ECU is a small embedded computer that controls a vehicle function." },
        { q:"What is a key idea of the Software-Defined Vehicle?", options:["Removing all software","Using only mechanical controls","Central computers and over-the-air updates","One ECU per light bulb"], a:2, why:"SDVs centralise computing so features can be updated over the air." }
      ]
    },
    { title:"How cars are developed",
      lessons:[
        { title:"The V-model", html:`
<p>Most automotive projects follow the <b>V-model</b>. The left side of the V goes from the big picture down to details; the right side tests each level on the way back up.</p>
<ol>
<li>Vehicle requirements → <i>vehicle validation</i></li>
<li>System architecture → <i>system integration tests</i></li>
<li>Software / hardware design → <i>integration tests</i></li>
<li>Implementation (code, circuits) → <i>unit tests</i></li>
</ol>
<p>Each design step has a matching test step, so every requirement can be traced to a test that proves it.</p>` },
        { title:"OEMs and suppliers", html:`
<p>The company whose brand is on the car is the <b>OEM</b> (Original Equipment Manufacturer). It designs the vehicle and integrates everything.</p>
<ul>
<li><b>Tier 1 suppliers</b> deliver complete systems to the OEM, such as a brake system or a radar module.</li>
<li><b>Tier 2 suppliers</b> deliver parts to Tier 1s, such as chips, sensors or software stacks.</li>
<li><b>Engineering service providers</b> supply engineers and test services to both.</li>
</ul>
<p>Jobs exist at every level. Starting at a supplier or a service provider is a common path for graduates.</p>` }
      ],
      quiz:[
        { q:"In the V-model, what is on the right side?", options:["Requirements","Testing and validation","Marketing","Production"], a:1, why:"The right side verifies each design level." },
        { q:"What is an OEM?", options:["A chip maker","The vehicle manufacturer whose brand is on the car","A test standard","A type of ECU"], a:1, why:"The OEM designs and integrates the vehicle." },
        { q:"Who usually delivers a complete radar module to the OEM?", options:["Tier 1 supplier","Tier 2 supplier","The customer","A dealer"], a:0, why:"Tier 1 suppliers deliver complete systems." }
      ]
    }
  ]
},
{
  id:"vehicle-architecture", title:"Vehicle Architecture Fundamentals", category:"Vehicle Architecture",
  level:"Beginner", premium:false, hours:4, icon:"🧩", skills:["E/E architecture","System architecture"],
  desc:"Distributed, domain and zonal E/E architectures, gateways, and how functions are spread across ECUs.",
  outline:["What is E/E architecture","Distributed architectures","Domain controllers","Zonal architectures","Gateways and network topology"]
},
{
  id:"electrical", title:"Automotive Electrical Systems", category:"Electrical & Electronics",
  level:"Beginner", premium:false, hours:4, icon:"⚡", skills:["Electrical systems","Wiring harness"],
  desc:"12 V and 48 V power nets, wiring harnesses, fuses, relays, sensors and actuators.",
  outline:["Power supply and battery","Wiring harness design","Fuses and relays","Sensors","Actuators","Grounding and EMC basics"]
},
{
  id:"embedded", title:"Automotive Embedded Systems", category:"Embedded Systems",
  level:"Intermediate", premium:true, hours:8, icon:"🔌", skills:["C","Embedded C","Microcontrollers","RTOS"],
  desc:"Microcontrollers, real-time operating systems, interrupts and embedded C for ECUs.",
  outline:["Microcontroller architecture","Embedded C for automotive","Interrupts and timers","Real-time operating systems","MISRA C","Bootloaders and flashing"]
},
{
  id:"can-networks", title:"CAN, LIN, CAN FD & Automotive Ethernet", category:"Communication Networks",
  level:"Intermediate", premium:false, hours:5, icon:"🛰️",
  skills:["CAN","LIN","CAN FD","Automotive Ethernet","CANoe"],
  desc:"How ECUs talk to each other: frames, arbitration, error handling, and when to use each bus.",
  chapters:[
    { title:"CAN fundamentals",
      lessons:[
        { title:"Why vehicles need a bus", html:`
<p>Early cars wired every sensor directly to every unit that needed it. With dozens of ECUs this meant kilometres of copper and heavy harnesses.</p>
<p><b>CAN (Controller Area Network)</b>, developed by Bosch in the 1980s, solves this with a shared two-wire bus. Every ECU connects to the same pair of wires: <code>CAN_H</code> and <code>CAN_L</code>.</p>
<h3>Key properties</h3>
<ul>
<li><b>Multi-master</b>: any node may start sending when the bus is free.</li>
<li><b>Broadcast</b>: every node sees every message; each one decides whether it cares.</li>
<li><b>Differential signalling</b>: the receiver reads the voltage difference between CAN_H and CAN_L, which makes the bus robust against electrical noise.</li>
<li>Typical speed: <b>500 kbit/s</b> on classic high-speed CAN (up to 1 Mbit/s).</li>
<li>The bus is terminated with a <b>120 Ω resistor</b> at each end.</li>
</ul>` },
        { title:"The CAN frame", html:`
<p>A classic CAN data frame contains these fields:</p>
<ol>
<li><b>SOF</b> — Start of Frame, one dominant bit.</li>
<li><b>Identifier</b> — 11 bits (standard) or 29 bits (extended). It names the <i>content</i> of the message, not the sender, and it sets its priority.</li>
<li><b>Control field</b> — includes the <b>DLC</b> (Data Length Code): 0 to 8 bytes.</li>
<li><b>Data field</b> — 0 to 8 bytes of signals, e.g. engine speed or door state.</li>
<li><b>CRC</b> — a 15-bit checksum so receivers can detect corrupted frames.</li>
<li><b>ACK</b> — any node that received the frame correctly writes a dominant bit here.</li>
<li><b>EOF</b> — End of Frame.</li>
</ol>
<h3>Signals</h3>
<p>The data bytes are split into <b>signals</b>. A signal has a start bit, a length, a <b>factor</b> and an <b>offset</b>. Physical value = raw × factor + offset. Example: raw 3200 × 0.25 = 800 rpm.</p>
<p>The description of every message and signal in a network is stored in a <b>DBC file</b>.</p>
<p>👉 Try it in the <a href="#/sim/can">CAN Bus Simulator</a>.</p>` },
        { title:"Arbitration and errors", html:`
<p>What happens when two ECUs start sending at the same moment? CAN uses <b>bitwise arbitration</b>.</p>
<ul>
<li>A <b>0 bit is dominant</b> and a 1 bit is recessive: if anyone sends 0, the bus reads 0.</li>
<li>Each sender reads the bus while it transmits its identifier. If it sent 1 but reads 0, it lost and stops.</li>
<li>Result: the message with the <b>lowest identifier wins</b> without any data being lost. The loser retries later.</li>
</ul>
<h3>Error handling</h3>
<p>Every node keeps a <b>Transmit Error Counter (TEC)</b> and a <b>Receive Error Counter (REC)</b>.</p>
<ul>
<li>A transmit error adds 8 to TEC; a successful transmission subtracts 1.</li>
<li>TEC or REC above 127 → <b>Error Passive</b>: the node may still talk but signals errors more quietly.</li>
<li>TEC above 255 → <b>Bus Off</b>: the node disconnects itself so a faulty ECU cannot block the whole network.</li>
</ul>` }
      ],
      quiz:[
        { q:"On CAN, which message wins arbitration?", options:["The longest one","The one with the lowest identifier","The one with the highest identifier","The one sent by the engine ECU"], a:1, why:"Dominant 0 bits win, so the lowest ID has the highest priority." },
        { q:"How many data bytes can a classic CAN frame carry?", options:["Up to 8","Up to 64","Exactly 4","Up to 1500"], a:0, why:"Classic CAN carries 0–8 bytes. CAN FD carries up to 64." },
        { q:"What happens when a node's TEC goes above 255?", options:["It speeds up","It enters Bus Off and stops transmitting","It becomes the master","Nothing"], a:1, why:"Bus Off protects the network from a faulty node." },
        { q:"A signal has raw value 200, factor 0.5 and offset −40. What is the physical value?", options:["60","100","140","160"], a:0, why:"200 × 0.5 − 40 = 60." }
      ]
    },
    { title:"LIN, CAN FD and Automotive Ethernet",
      lessons:[
        { title:"LIN and CAN FD", html:`
<h3>LIN — Local Interconnect Network</h3>
<ul>
<li>Single wire, up to <b>20 kbit/s</b>, very low cost.</li>
<li><b>Master–slave</b>: one master node sends a header; the addressed slave answers.</li>
<li>Used for simple comfort functions: window lifts, mirrors, seat motors, rain sensors.</li>
</ul>
<h3>CAN FD — Flexible Data-rate</h3>
<ul>
<li>Up to <b>64 data bytes</b> per frame.</li>
<li>The data phase can switch to a higher bit rate (often 2–5 Mbit/s).</li>
<li>Needed for larger data such as security information and ECU software updates.</li>
</ul>` },
        { title:"Automotive Ethernet", html:`
<p>Cameras, radars, central computers and infotainment need far more bandwidth than CAN can offer.</p>
<ul>
<li><b>100BASE-T1</b> and <b>1000BASE-T1</b>: 100 Mbit/s or 1 Gbit/s over a single twisted pair.</li>
<li><b>Switched</b> network: point-to-point links connected through switches, not a shared bus.</li>
<li>Protocols on top: <b>SOME/IP</b> for service-oriented communication, <b>DoIP</b> for diagnostics, <b>TSN</b> for time-sensitive traffic.</li>
</ul>
<h3>Choosing the right network</h3>
<table><tr><th>Bus</th><th>Speed</th><th>Typical use</th></tr>
<tr><td>LIN</td><td>20 kbit/s</td><td>Seats, mirrors, windows</td></tr>
<tr><td>CAN</td><td>500 kbit/s</td><td>Powertrain, chassis, body</td></tr>
<tr><td>CAN FD</td><td>2–5 Mbit/s</td><td>Newer powertrain, security, flashing</td></tr>
<tr><td>Ethernet</td><td>100 Mbit/s – 10 Gbit/s</td><td>Cameras, ADAS, central computers</td></tr></table>` }
      ],
      quiz:[
        { q:"Which network is master–slave and single wire?", options:["CAN","LIN","Ethernet","FlexRay"], a:1, why:"LIN uses one master and several slaves on a single wire." },
        { q:"Maximum payload of a CAN FD frame?", options:["8 bytes","16 bytes","64 bytes","1 kB"], a:2, why:"CAN FD extends the payload to 64 bytes." },
        { q:"Which protocol is used for service-oriented communication over Automotive Ethernet?", options:["SOME/IP","LIN","OBD-II","UDS on CAN"], a:0, why:"SOME/IP = Scalable service-Oriented MiddlewarE over IP." }
      ]
    }
  ]
},
{
  id:"adas", title:"Advanced Driver Assistance Systems", category:"ADAS",
  level:"Intermediate", premium:true, hours:7, icon:"📡", skills:["ADAS","Sensor fusion","Radar","Camera"],
  desc:"Radar, camera, lidar and ultrasonic sensors, sensor fusion, and functions like ACC, AEB and lane keeping.",
  outline:["SAE levels of automation","Radar sensors","Camera systems","Lidar and ultrasonic","Sensor fusion","ACC, AEB and LKA functions"]
},
{
  id:"autonomous", title:"Introduction to Autonomous Vehicles", category:"Autonomous Driving",
  level:"Intermediate", premium:true, hours:6, icon:"🤖", skills:["Autonomous driving","Perception","Path planning"],
  desc:"Perception, localisation, planning and control — the building blocks of self-driving cars.",
  outline:["The autonomy stack","Perception","Localisation and maps","Planning","Control","Safety and validation"]
},
{
  id:"iso26262", title:"Functional Safety — ISO 26262", category:"Functional Safety",
  level:"Advanced", premium:true, hours:6, icon:"🛡️", skills:["ISO 26262","Functional safety","HARA","FMEA"],
  desc:"Hazard analysis, ASIL levels, safety goals and the safety lifecycle explained with practical examples.",
  chapters:[
    { title:"Safety basics",
      lessons:[
        { title:"What functional safety means", html:`
<p><b>Functional safety</b> is the absence of unreasonable risk caused by malfunctions of electrical and electronic systems.</p>
<p><b>ISO 26262</b> is the international standard for functional safety of road vehicles. It covers the whole lifecycle: concept, development, production, operation and decommissioning.</p>
<h3>Two kinds of failure</h3>
<ul>
<li><b>Systematic failures</b> — mistakes in requirements, design or code. They are prevented by good processes, reviews and testing.</li>
<li><b>Random hardware failures</b> — a component breaks during use. They are handled by diagnostics and safety mechanisms, and measured with hardware metrics.</li>
</ul>
<p>Example: an electronic steering system must never turn the wheels on its own. Functional safety is about making sure that hazard is controlled even if a sensor or chip fails.</p>` },
        { title:"HARA and ASIL", html:`
<p>The <b>Hazard Analysis and Risk Assessment (HARA)</b> looks at the vehicle function in many driving situations and rates each hazard on three scales:</p>
<ul>
<li><b>Severity (S0–S3)</b> — how badly people could be hurt.</li>
<li><b>Exposure (E0–E4)</b> — how often the driving situation occurs.</li>
<li><b>Controllability (C0–C3)</b> — how easily the driver can avoid harm.</li>
</ul>
<p>The combination gives an <b>ASIL</b> (Automotive Safety Integrity Level): <b>QM</b> (no special safety requirements), then <b>A, B, C, D</b>. ASIL D is the strictest.</p>
<h3>Practical example</h3>
<p>Unintended full braking at high speed on a motorway: S3 (life-threatening), E4 (common situation), C3 (hard to control) → <b>ASIL D</b>.</p>
<p>Each hazard leads to a <b>safety goal</b>, e.g. "Avoid unintended braking above 0.3 g".</p>` }
      ],
      quiz:[
        { q:"What is the strictest ASIL?", options:["QM","ASIL A","ASIL C","ASIL D"], a:3, why:"ASIL D has the highest requirements." },
        { q:"Which three parameters determine an ASIL?", options:["Speed, mass, temperature","Severity, Exposure, Controllability","Cost, time, quality","Voltage, current, power"], a:1, why:"S, E and C are rated in the HARA." },
        { q:"A bug in the requirements is an example of…", options:["A random hardware failure","A systematic failure","Wear-out","EMC interference"], a:1, why:"Mistakes in requirements, design or code are systematic." }
      ]
    },
    { title:"The safety lifecycle",
      lessons:[
        { title:"From safety goals to requirements", html:`
<p>Safety goals are refined step by step:</p>
<ol>
<li><b>Safety goal</b> (vehicle level) — e.g. avoid unintended steering.</li>
<li><b>Functional safety concept</b> — functional safety requirements and their allocation to system elements.</li>
<li><b>Technical safety concept</b> — technical requirements for hardware and software, including safety mechanisms such as plausibility checks, watchdogs and redundant sensors.</li>
<li><b>Hardware and software safety requirements</b> — implemented and verified per ASIL.</li>
</ol>
<p><b>ASIL decomposition</b> lets you split a high-ASIL requirement across independent redundant elements, e.g. ASIL D = ASIL B(D) + ASIL B(D).</p>` },
        { title:"Analyses and the safety case", html:`
<p>Engineers use structured analyses to find weak points:</p>
<ul>
<li><b>FMEA</b> — Failure Mode and Effects Analysis (bottom-up).</li>
<li><b>FTA</b> — Fault Tree Analysis (top-down from a hazard).</li>
<li><b>FMEDA</b> — adds failure rates and diagnostic coverage for hardware metrics.</li>
</ul>
<p>Everything is collected in the <b>safety case</b>: the argument, backed by evidence, that the system is acceptably safe. Independent <b>confirmation reviews</b> and <b>functional safety assessments</b> check it.</p>` }
      ],
      quiz:[
        { q:"Which analysis starts from a hazard and works top-down?", options:["FMEA","FTA","Unit test","Code review"], a:1, why:"Fault Tree Analysis is top-down." },
        { q:"What is the safety case?", options:["A plastic housing","The documented argument and evidence that the system is safe","A crash test","An airbag module"], a:1, why:"The safety case argues safety with evidence." },
        { q:"ASIL decomposition is used to…", options:["Lower costs by skipping tests","Split a requirement across independent redundant elements","Remove safety goals","Increase exposure"], a:1, why:"Decomposition relies on independence of redundant elements." }
      ]
    }
  ]
},
{
  id:"autosar", title:"Classic & Adaptive AUTOSAR", category:"AUTOSAR",
  level:"Advanced", premium:true, hours:8, icon:"🏗️", skills:["AUTOSAR","Embedded C","RTE"],
  desc:"Software components, the RTE, basic software and the Adaptive platform for high-performance computers.",
  outline:["Why AUTOSAR exists","Classic layered architecture","SWCs and the RTE","Basic Software modules","Adaptive AUTOSAR","Configuration tools and workflow"]
},
{
  id:"powertrain", title:"ICE, Hybrid & Electric Powertrains", category:"Powertrain",
  level:"Beginner", premium:false, hours:4, icon:"⚙️", skills:["Powertrain","Hybrid systems"],
  desc:"Internal combustion engines, hybrid topologies and electric drives compared.",
  outline:["How a combustion engine works","Transmissions","Hybrid architectures","Electric drive units","Efficiency and emissions"]
},
{
  id:"ev", title:"EV Architecture & Battery Management", category:"Electric Vehicles",
  level:"Intermediate", premium:true, hours:6, icon:"🔋", skills:["EV","Battery management","BMS","High voltage"],
  desc:"High-voltage systems, battery cells and packs, BMS functions, charging and thermal management.",
  outline:["EV high-voltage architecture","Cells, modules and packs","Battery Management System","State of charge and health","Charging standards","Thermal management"]
},
{
  id:"software", title:"Automotive Software Development", category:"Automotive Software",
  level:"Intermediate", premium:false, hours:6, icon:"💻", skills:["C","C++","Python","Automotive SPICE","Git"],
  desc:"Automotive SPICE, model-based development, coding standards and CI for vehicle software.",
  outline:["Automotive SPICE","Requirements engineering","Model-based development (MATLAB/Simulink)","Coding standards","Version control and CI","Over-the-air updates"]
},
{
  id:"testing", title:"Automotive Testing Fundamentals", category:"Testing & Validation",
  level:"Intermediate", premium:false, hours:5, icon:"🧪", skills:["Testing","HIL","CANoe","Validation"],
  desc:"MIL, SIL, HIL and vehicle testing, test specifications and test automation.",
  outline:["Verification vs validation","MIL and SIL testing","HIL test benches","Writing test specifications","Test automation","Vehicle and field testing"]
},
{
  id:"diagnostics", title:"UDS, OBD-II & Diagnostic Systems", category:"Diagnostics",
  level:"Intermediate", premium:false, hours:4, icon:"🩺", skills:["UDS","OBD-II","Diagnostics","DTC"],
  desc:"How workshops and engineers talk to ECUs: diagnostic trouble codes, UDS services and OBD-II.",
  chapters:[
    { title:"Diagnostic basics",
      lessons:[
        { title:"DTCs and OBD-II", html:`
<p>ECUs constantly monitor their sensors and actuators. When they detect a fault, they store a <b>DTC (Diagnostic Trouble Code)</b> in memory.</p>
<h3>OBD-II</h3>
<p><b>On-Board Diagnostics II</b> is a legally required standard for emissions-related diagnostics. Every car has a standard 16-pin OBD connector, usually under the dashboard.</p>
<p>OBD-II codes look like <code>P0117</code>:</p>
<ul>
<li>First letter: <b>P</b> powertrain, <b>C</b> chassis, <b>B</b> body, <b>U</b> network.</li>
<li><code>0</code> = generic code defined by the standard, <code>1</code> = manufacturer specific.</li>
<li>Last digits identify the fault. <code>P0117</code> = Engine coolant temperature sensor circuit low.</li>
</ul>
<p>Each DTC has a <b>status byte</b> showing e.g. whether the fault is active now, confirmed, or only pending.</p>` },
        { title:"UDS — Unified Diagnostic Services", html:`
<p><b>UDS (ISO 14229)</b> is the diagnostic protocol used by engineers and workshops for all ECUs, not only emissions.</p>
<p>A tester sends a <b>request</b> starting with a Service ID (SID). The ECU answers with a <b>positive response</b> (SID + 0x40) or a <b>negative response</b> <code>7F SID NRC</code>.</p>
<table><tr><th>SID</th><th>Service</th></tr>
<tr><td>0x10</td><td>Diagnostic Session Control</td></tr>
<tr><td>0x11</td><td>ECU Reset</td></tr>
<tr><td>0x14</td><td>Clear Diagnostic Information</td></tr>
<tr><td>0x19</td><td>Read DTC Information</td></tr>
<tr><td>0x22</td><td>Read Data By Identifier</td></tr>
<tr><td>0x27</td><td>Security Access</td></tr>
<tr><td>0x2E</td><td>Write Data By Identifier</td></tr>
<tr><td>0x31</td><td>Routine Control</td></tr>
<tr><td>0x3E</td><td>Tester Present</td></tr></table>
<p>Example: request <code>22 F1 90</code> reads the VIN. Positive response: <code>62 F1 90</code> followed by 17 ASCII characters.</p>
<p>👉 Practise in the <a href="#/sim/diag">Diagnostics Simulator</a>.</p>` }
      ],
      quiz:[
        { q:"What does the letter U in a DTC like U0100 mean?", options:["Powertrain","Body","Network / communication","Chassis"], a:2, why:"U codes are network-related." },
        { q:"What is the positive response SID to a 0x22 request?", options:["0x22","0x62","0x7F","0xA2"], a:1, why:"Positive response = request SID + 0x40." },
        { q:"A negative response always starts with…", options:["0x40","0x7F","0xFF","0x10"], a:1, why:"Negative response format is 7F SID NRC." },
        { q:"Which UDS service clears stored DTCs?", options:["0x10","0x14","0x19","0x3E"], a:1, why:"0x14 = ClearDiagnosticInformation." }
      ]
    }
  ]
}
];
