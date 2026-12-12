/* Full lessons for the courses that started as outlines.
   Attached to AX.courses by id; the outline stays as a "what's next" list. */
(function(){
const L = {
"vehicle-architecture":[
  { title:"What E/E architecture is",
    lessons:[
      { title:"Functions, ECUs and networks", html:`
<p>The <b>E/E architecture</b> (electrical/electronic architecture) describes how a vehicle's functions are split across hardware and how that hardware is connected.</p>
<p>Engineers look at it in layers:</p>
<ul>
<li><b>Functional view</b> — what the car does: adaptive cruise, central locking, battery charging.</li>
<li><b>Logical view</b> — the software components that implement each function and the signals they exchange.</li>
<li><b>Physical view</b> — the ECUs, sensors, actuators, networks, power supply and wiring harness.</li>
</ul>
<p>A single customer function often spans several ECUs. Central locking, for example, involves the key fob receiver, the body control module, door modules and the instrument cluster.</p>
<h3>Why it matters</h3>
<p>The architecture decides cost, weight, wiring length, how fast software can be updated, and how hard it is to meet safety and security requirements. It is decided years before a car reaches production.</p>` },
      { title:"Distributed architectures", html:`
<p>Until about 2015 most cars used a <b>distributed architecture</b>: one ECU per function, added whenever a new feature appeared.</p>
<ul>
<li>Easy for suppliers: each delivers a complete "black box" with hardware and software.</li>
<li>Each new ECU adds cost, weight, wiring and a separate software release.</li>
<li>Premium cars reached more than 100 ECUs connected by many CAN, LIN, FlexRay and MOST networks.</li>
</ul>
<p>A <b>central gateway</b> connects the networks and routes signals between them, for example vehicle speed from the powertrain CAN to the body CAN.</p>
<p>👉 Try routing in the <a href="#/sim/gateway">ECU Gateway Simulator</a>.</p>` }
    ],
    quiz:[
      { q:"Which view of the architecture shows ECUs, wiring and networks?", options:["Functional","Logical","Physical","Commercial"], a:2, why:"The physical view contains the hardware and its connections." },
      { q:"A main weakness of distributed architectures is…", options:["Too few ECUs","Growing cost, weight and wiring with each new feature","No networks at all","They cannot use CAN"], a:1, why:"Each function adds its own ECU and wiring." },
      { q:"What does a central gateway do?", options:["Charges the battery","Routes messages between different networks","Replaces all sensors","Controls the airbags"], a:1, why:"The gateway forwards signals between networks." }
    ]},
  { title:"Domain and zonal architectures",
    lessons:[
      { title:"Domain controllers", html:`
<p>A <b>domain architecture</b> groups functions by domain — powertrain, chassis, body, infotainment, ADAS — and gives each domain a powerful <b>domain controller</b>.</p>
<ul>
<li>Fewer, more capable ECUs.</li>
<li>Software from different suppliers runs on the same controller, often with AUTOSAR.</li>
<li>Domain controllers are connected by an Automotive Ethernet backbone.</li>
</ul>
<p>The problem: sensors and actuators are still wired to their domain controller, wherever they sit in the car. A door sensor might be wired all the way to a body controller in the dashboard.</p>` },
      { title:"Zonal architectures", html:`
<p>A <b>zonal architecture</b> groups hardware by <b>location</b>: front-left, front-right, rear, and so on.</p>
<ul>
<li><b>Zone controllers</b> connect nearby sensors and actuators and distribute power locally.</li>
<li>One or two <b>central computers</b> run most vehicle functions.</li>
<li>Zones and central computers talk over Ethernet.</li>
</ul>
<h3>Benefits</h3>
<ul><li>Shorter, lighter wiring harness that is easier to build automatically.</li>
<li>Software separated from hardware: the basis of the Software-Defined Vehicle.</li>
<li>Features can be added with over-the-air updates.</li></ul>
<p>👉 Compare the three approaches in the <a href="#/sim/arch">Vehicle Architecture Simulator</a>.</p>` }
    ],
    quiz:[
      { q:"Zonal architectures group hardware by…", options:["Supplier","Domain","Location in the vehicle","Colour"], a:2, why:"Zone controllers serve the sensors and actuators near them." },
      { q:"Which network usually forms the backbone between domain or zone controllers?", options:["LIN","Automotive Ethernet","Analogue wires","Bluetooth"], a:1, why:"Ethernet provides the bandwidth central computing needs." },
      { q:"A key benefit of zonal architectures is…", options:["Longer wiring","More ECUs","A shorter, lighter harness and central software","No software updates"], a:2, why:"Local zones shorten the wiring; central computers hold the software." }
    ]}
],
"electrical":[
  { title:"Power supply",
    lessons:[
      { title:"Battery, alternator and power nets", html:`
<p>Every car has a <b>low-voltage power net</b>, traditionally <b>12 V</b>, that supplies ECUs, lights, motors and sensors.</p>
<ul>
<li><b>Combustion cars</b>: a 12 V lead-acid battery starts the engine; the <b>alternator</b> charges it and supplies loads while driving (about 14 V).</li>
<li><b>Electric cars</b>: a <b>DC/DC converter</b> takes energy from the high-voltage battery and supplies the 12 V net.</li>
<li><b>48 V</b> nets are used for mild hybrids and high-power loads such as electric turbochargers or active suspension. Four times the voltage means a quarter of the current for the same power, so thinner wires.</li>
</ul>
<h3>Quiescent current</h3>
<p>When the car is parked, ECUs must sleep. If one stays awake, it drains the battery in days. Network management on CAN coordinates when ECUs may sleep.</p>` },
      { title:"Fuses, relays and grounding", html:`
<ul>
<li><b>Fuses</b> protect wires from overheating when a short circuit causes too much current. The fuse must blow before the wire is damaged.</li>
<li><b>Relays</b> let a small control current switch a large load, e.g. the starter or the cooling fan.</li>
<li><b>Smart power switches</b> (high-side drivers) replace many fuses and relays: they switch loads electronically, measure current and report faults to the ECU.</li>
<li><b>Grounding</b>: the car body is usually the return path. Bad ground connections cause some of the hardest-to-find electrical faults.</li>
</ul>
<h3>EMC</h3>
<p><b>Electromagnetic compatibility</b> means devices neither disturb others nor get disturbed. Twisted pairs, shielding and filtering keep networks like CAN reliable next to noisy motors.</p>` }
    ],
    quiz:[
      { q:"What supplies the 12 V net in an electric car?", options:["An alternator","A DC/DC converter from the HV battery","Solar panels only","The charging cable"], a:1, why:"The DC/DC converter steps down from the high-voltage battery." },
      { q:"Why use 48 V for high-power loads?", options:["Lower current, so thinner wires","It is safer than 5 V","It removes the need for fuses","Lights are brighter"], a:0, why:"P = U × I: four times the voltage, a quarter of the current." },
      { q:"A fuse protects…", options:["The software","The wire from overheating","The driver's data","The paint"], a:1, why:"Fuses limit current so the wire is not damaged." }
    ]},
  { title:"Sensors and actuators",
    lessons:[
      { title:"Sensors", html:`
<p>Sensors turn physical quantities into electrical signals the ECU can read.</p>
<table><tr><th>Sensor</th><th>Measures</th><th>Principle</th></tr>
<tr><td>NTC thermistor</td><td>Coolant or air temperature</td><td>Resistance falls as temperature rises</td></tr>
<tr><td>Hall sensor</td><td>Wheel speed, crankshaft position</td><td>Magnetic field changes</td></tr>
<tr><td>Pressure sensor</td><td>Brake, fuel, tyre pressure</td><td>Piezoresistive membrane</td></tr>
<tr><td>Accelerometer / gyro</td><td>Crash, stability control</td><td>MEMS micro-structures</td></tr></table>
<p>The ECU checks each signal is in a plausible range. A coolant sensor reading below the possible minimum means a short circuit — exactly what sets DTC <code>P0117</code> in the <a href="#/sim/diag">Diagnostics Simulator</a>.</p>` },
      { title:"Actuators", html:`
<p>Actuators turn ECU commands into physical action.</p>
<ul>
<li><b>DC motors</b> — windows, seats, mirrors, wipers.</li>
<li><b>Solenoids</b> — injectors, valves, door locks.</li>
<li><b>Brushless motors</b> — pumps, fans, electric power steering.</li>
<li><b>LEDs</b> — lighting, often controlled by PWM.</li>
</ul>
<h3>PWM</h3>
<p><b>Pulse-width modulation</b> switches a load on and off very fast. The share of "on" time (duty cycle) sets the average power: 30% duty cycle ≈ 30% fan speed or brightness. It is efficient because the switch is either fully on or fully off.</p>
<p>ECUs drive actuators through H-bridges or high-side drivers and monitor current to detect open loads or short circuits.</p>` }
    ],
    quiz:[
      { q:"Which sensor type is common for wheel speed?", options:["NTC thermistor","Hall sensor","Microphone","Strain gauge"], a:1, why:"Hall sensors detect the passing teeth of a magnetic encoder." },
      { q:"A PWM duty cycle of 25% means…", options:["The load is on 25% of the time","Voltage is 25 V","Frequency is 25 Hz","The load is off"], a:0, why:"Duty cycle is the fraction of each period the output is on." },
      { q:"How does an ECU usually detect a disconnected actuator?", options:["It asks the driver","By monitoring current (open load)","It cannot","By GPS"], a:1, why:"No current when switched on indicates an open load." }
    ]}
],
"embedded":[
  { title:"Microcontrollers and embedded C",
    lessons:[
      { title:"Inside an automotive microcontroller", html:`
<p>An ECU is built around a <b>microcontroller (MCU)</b>: CPU, memory and peripherals on one chip.</p>
<ul>
<li><b>Flash</b> stores the program; <b>RAM</b> holds variables; <b>EEPROM / data flash</b> keeps values such as DTCs and calibration after power-off.</li>
<li><b>Peripherals</b>: ADC (reads analogue sensors), timers and PWM, CAN/LIN/Ethernet controllers, GPIO.</li>
<li><b>Automotive-grade</b>: −40 °C to 125 °C or more, long-term availability, and safety features such as <b>lockstep cores</b> (two cores run the same code and compare results) and <b>ECC memory</b>.</li>
</ul>
<p>Common families include Infineon AURIX, NXP S32 and Renesas RH850.</p>` },
      { title:"Embedded C essentials", html:`
<p>Most ECU code is written in <b>C</b>. Key habits differ from desktop programming:</p>
<ul>
<li><b>Fixed-width types</b>: use <code>uint8_t</code>, <code>int16_t</code>, <code>uint32_t</code> so sizes are clear on every compiler.</li>
<li><b>Bit manipulation</b> to read and set registers: <code>reg |= (1u &lt;&lt; 3);</code> sets bit 3, <code>reg &amp;= ~(1u &lt;&lt; 3);</code> clears it.</li>
<li><b>volatile</b> for variables changed by hardware or interrupts, so the compiler always reads them from memory.</li>
<li><b>No dynamic memory</b> (<code>malloc</code>) in safety code: memory use must be known in advance.</li>
<li><b>Fixed-point maths</b> where there is no FPU: store 23.5 °C as the integer 235 with a factor of 0.1.</li>
</ul>
<h3>MISRA C</h3>
<p><b>MISRA C</b> is a set of coding rules that avoids risky C constructs. Most OEMs require it, and static analysis tools check it automatically.</p>` }
    ],
    quiz:[
      { q:"Where does an ECU store DTCs so they survive power-off?", options:["RAM","Registers","EEPROM / data flash","The CPU cache"], a:2, why:"Non-volatile memory keeps data without power." },
      { q:"Why declare a variable volatile?", options:["To make it faster","Because hardware or an ISR can change it","To save memory","To make it constant"], a:1, why:"volatile stops the compiler from caching the value." },
      { q:"What does reg &= ~(1u << 3) do?", options:["Sets bit 3","Clears bit 3","Toggles bit 3","Reads bit 3"], a:1, why:"AND with an inverted mask clears that bit." }
    ]},
  { title:"Real-time behaviour",
    lessons:[
      { title:"Interrupts and timing", html:`
<p>Embedded systems must react within a guaranteed time: they are <b>real-time systems</b>.</p>
<ul>
<li>An <b>interrupt</b> stops normal code when an event happens (CAN frame received, timer expired) and runs an <b>ISR</b> (interrupt service routine).</li>
<li>ISRs must be short: set a flag or copy data, then return. Long work happens in a task.</li>
<li><b>Worst-case execution time (WCET)</b> matters more than average speed. A brake function that is usually fast but sometimes late is not acceptable.</li>
</ul>
<h3>Watchdog</h3>
<p>A <b>watchdog timer</b> resets the MCU if software stops "kicking" it in time — protection against hung code.</p>` },
      { title:"RTOS and scheduling", html:`
<p>A <b>real-time operating system</b> runs several tasks and decides which one uses the CPU.</p>
<ul>
<li>Automotive ECUs typically use an <b>OSEK/AUTOSAR OS</b>: static configuration, tasks and priorities defined at build time.</li>
<li><b>Preemptive, priority-based scheduling</b>: a higher-priority task interrupts a lower one when it becomes ready.</li>
<li>Typical task rates: 1 ms, 5 ms, 10 ms, 100 ms.</li>
</ul>
<h3>Shared data</h3>
<p>When two tasks use the same variable, a <b>race condition</b> can corrupt it. Protect shared data with resources (priority ceiling), by briefly disabling interrupts, or by design so only one task writes.</p>` }
    ],
    quiz:[
      { q:"What should an ISR do?", options:["Long calculations","As little as possible, then return","Print to a screen","Wait for user input"], a:1, why:"Short ISRs keep the system responsive." },
      { q:"A watchdog timer…", options:["Measures temperature","Resets the MCU if software hangs","Counts CAN frames","Encrypts flash"], a:1, why:"If it is not serviced in time, it resets the system." },
      { q:"In preemptive priority scheduling, a ready higher-priority task…", options:["Waits for the lower one to finish","Interrupts the lower-priority task","Is ignored","Runs on a second car"], a:1, why:"Preemption lets urgent work run immediately." }
    ]}
],
"adas":[
  { title:"Sensors",
    lessons:[
      { title:"SAE levels and ADAS functions", html:`
<p><b>SAE J3016</b> defines six levels of driving automation:</p>
<ul>
<li><b>Level 0</b> — warnings only (e.g. lane departure warning).</li>
<li><b>Level 1</b> — steering <i>or</i> speed control (e.g. adaptive cruise control).</li>
<li><b>Level 2</b> — steering <i>and</i> speed, but the driver monitors at all times.</li>
<li><b>Level 3</b> — the system drives in defined conditions; the driver must take over when asked.</li>
<li><b>Level 4</b> — no takeover needed within the operational design domain.</li>
<li><b>Level 5</b> — drives everywhere a human could.</li>
</ul>
<h3>Common functions</h3>
<p><b>ACC</b> (adaptive cruise control), <b>AEB</b> (automatic emergency braking), <b>LKA</b> (lane keeping assist), <b>BSD</b> (blind spot detection), parking assist, traffic sign recognition.</p>` },
      { title:"Radar, camera, lidar, ultrasonic", html:`
<table><tr><th>Sensor</th><th>Strengths</th><th>Weaknesses</th></tr>
<tr><td><b>Radar</b> (77 GHz)</td><td>Measures distance and relative speed directly (Doppler); works in rain, fog and darkness</td><td>Low resolution; poor at classifying objects</td></tr>
<tr><td><b>Camera</b></td><td>Classifies objects, reads signs and lane markings; cheap</td><td>Needs light; affected by glare, rain and dirt; distance is estimated</td></tr>
<tr><td><b>Lidar</b></td><td>Precise 3D shape and distance</td><td>Cost; affected by heavy rain, snow and fog</td></tr>
<tr><td><b>Ultrasonic</b></td><td>Cheap, good at very short range</td><td>Only a few metres</td></tr></table>
<p>No sensor is perfect, which is why ADAS combines them.</p>
<p>👉 Change the weather in the <a href="#/sim/adas">ADAS Simulator</a> and watch which sensors still see the car ahead.</p>` }
    ],
    quiz:[
      { q:"At SAE Level 2, who must monitor the road?", options:["The system","The driver","Nobody","A remote operator"], a:1, why:"Level 2 is assistance; the driver supervises continuously." },
      { q:"Which sensor directly measures relative speed?", options:["Camera","Radar","Ultrasonic","Lidar only in daylight"], a:1, why:"Radar uses the Doppler effect." },
      { q:"Which sensor is best at reading traffic signs?", options:["Radar","Ultrasonic","Camera","GPS"], a:2, why:"Cameras capture colour and shape." }
    ]},
  { title:"Fusion and functions",
    lessons:[
      { title:"Sensor fusion", html:`
<p><b>Sensor fusion</b> combines data from several sensors into one more reliable picture of the surroundings.</p>
<ul>
<li><b>Object-level (late) fusion</b>: each sensor detects objects; a fusion module matches and merges them. Common in today's cars.</li>
<li><b>Low-level (early) fusion</b>: raw data is combined before detection. More information, much more computing.</li>
</ul>
<p>Fusion tracks each object over time with a filter (often a Kalman filter), estimating position, speed and how confident it is.</p>
<p>Example: the radar sees an object 40 m ahead closing at 5 m/s; the camera sees a car at about the same place. Fused: "car, 40 m, closing at 5 m/s, high confidence".</p>` },
      { title:"ACC and AEB", html:`
<h3>Adaptive Cruise Control</h3>
<p>ACC keeps a set speed, and when a slower vehicle is ahead it keeps a <b>time gap</b>, usually 1–2.5 s. At 100 km/h (27.8 m/s), a 1.8 s gap is 50 m.</p>
<h3>Automatic Emergency Braking</h3>
<p>AEB watches the <b>time to collision</b>: TTC = distance ÷ closing speed.</p>
<ol>
<li>TTC below about 2.5 s → <b>warning</b> to the driver.</li>
<li>TTC below about 1.6 s → <b>partial braking</b>.</li>
<li>TTC below about 1 s → <b>full braking</b>.</li>
</ol>
<p>Thresholds depend on the vehicle and the situation. False braking is dangerous too, so AEB needs high confidence from fusion before it brakes hard.</p>` }
    ],
    quiz:[
      { q:"Distance 30 m, closing speed 15 m/s. What is the TTC?", options:["0.5 s","2 s","15 s","45 s"], a:1, why:"TTC = 30 ÷ 15 = 2 s." },
      { q:"ACC with a 2 s gap at 20 m/s keeps a distance of…", options:["10 m","20 m","40 m","200 m"], a:2, why:"Distance = speed × time gap = 40 m." },
      { q:"Object-level fusion merges…", options:["Raw pixels and radar echoes","Objects detected by each sensor","Only GPS positions","CAN IDs"], a:1, why:"Each sensor first detects objects; fusion merges them." }
    ]}
],
"autonomous":[
  { title:"The autonomy stack",
    lessons:[
      { title:"Sense, plan, act", html:`
<p>A self-driving system repeats one loop many times per second:</p>
<ol>
<li><b>Perception</b> — what is around me? Detect and track vehicles, pedestrians, lanes, signs and free space.</li>
<li><b>Localisation</b> — exactly where am I? Usually to within ~10 cm, using GNSS, IMU, wheel odometry and matching sensor data to an HD map.</li>
<li><b>Prediction</b> — what will others do in the next few seconds?</li>
<li><b>Planning</b> — which route, which manoeuvre (change lane, yield, stop), which exact trajectory?</li>
<li><b>Control</b> — turn the trajectory into steering, throttle and brake commands.</li>
</ol>
<p>Some teams train large neural networks to do several of these steps at once (<b>end-to-end</b> driving), but safety arguments are easier with clearly separated modules.</p>` },
      { title:"The operational design domain", html:`
<p>The <b>ODD</b> (operational design domain) defines where and when the system is designed to work:</p>
<ul><li>Road types (motorway only, city centre…)</li><li>Speed range</li><li>Weather and lighting</li><li>Geographic area</li></ul>
<p>Outside the ODD, a Level 3 system hands control back to the driver; a Level 4 system must reach a <b>minimal risk condition</b> on its own, such as stopping safely on the hard shoulder.</p>
<p>Defining a narrow ODD is how robotaxi services launch safely in specific cities first.</p>` }
    ],
    quiz:[
      { q:"Which step estimates what other road users will do next?", options:["Localisation","Prediction","Control","Perception"], a:1, why:"Prediction forecasts the motion of others." },
      { q:"What does ODD stand for?", options:["Optical Distance Detector","Operational Design Domain","Onboard Driving Diagnostics","Object Detection Data"], a:1, why:"The ODD defines the conditions the system is built for." },
      { q:"Outside its ODD a Level 4 vehicle must…", options:["Keep driving","Reach a minimal risk condition on its own","Ask the passenger to drive","Switch to Level 5"], a:1, why:"Level 4 handles fallback without a driver." }
    ]},
  { title:"Planning, control and validation",
    lessons:[
      { title:"Planning and control", html:`
<p><b>Planning</b> works on three time scales:</p>
<ul><li><b>Route</b> — which roads to take (minutes).</li><li><b>Behaviour</b> — follow, overtake, yield, merge (seconds).</li><li><b>Motion / trajectory</b> — the exact path and speed profile for the next few seconds, avoiding obstacles and staying comfortable.</li></ul>
<p><b>Control</b> follows the trajectory. Common methods: <b>PID</b> controllers for speed, <b>pure pursuit</b> or <b>Stanley</b> controllers for steering, and <b>MPC</b> (model predictive control), which optimises the next few seconds of commands using a model of the vehicle.</p>` },
      { title:"How to prove it is safe", html:`
<p>Driving billions of kilometres to prove safety statistically is not practical. Teams combine:</p>
<ul>
<li><b>Simulation</b> of millions of scenarios, including rare dangerous ones.</li>
<li><b>Scenario-based testing</b> with formats like ASAM OpenSCENARIO.</li>
<li><b>Proving-ground tests</b> for critical manoeuvres.</li>
<li><b>Road testing</b> with safety drivers.</li>
</ul>
<p>Standards: <b>ISO 26262</b> (faults in E/E systems), <b>ISO 21448 SOTIF</b> (safety when nothing is broken but the system misjudges a situation, e.g. a sensor fooled by glare) and <b>UL 4600</b> (safety case for autonomous products).</p>` }
    ],
    quiz:[
      { q:"Which controller optimises future commands using a vehicle model?", options:["PID","MPC","Bang-bang","Watchdog"], a:1, why:"Model Predictive Control plans ahead with a model." },
      { q:"SOTIF (ISO 21448) addresses…", options:["Random hardware failures","Hazards from limitations of the intended function","Paint quality","Battery recycling"], a:1, why:"SOTIF covers hazards without a fault, such as sensor limits." },
      { q:"Why is simulation essential for validation?", options:["It is required by law to be the only method","Rare dangerous scenarios can be tested at scale","Real roads are illegal","It replaces all sensors"], a:1, why:"Simulation covers millions of variations safely." }
    ]}
],
"autosar":[
  { title:"Classic AUTOSAR",
    lessons:[
      { title:"Why AUTOSAR exists", html:`
<p><b>AUTOSAR</b> (AUTomotive Open System ARchitecture) is a standard software architecture founded in 2003 by OEMs and suppliers.</p>
<p>Before AUTOSAR, every supplier wrote its own drivers, communication stack and OS for every ECU. Reusing software meant rewriting it.</p>
<h3>Goals</h3>
<ul><li>Separate application software from hardware.</li><li>Standard interfaces so software components from different suppliers fit together.</li><li>Reuse of basic software across projects.</li><li>Tool-based configuration instead of hand-written glue code.</li></ul>
<p><b>Classic Platform</b> targets deeply embedded ECUs with static configuration. <b>Adaptive Platform</b> targets high-performance computers.</p>` },
      { title:"Layers, SWCs and the RTE", html:`
<p>The Classic architecture has three main layers:</p>
<ol>
<li><b>Application layer</b> — <b>Software Components (SWCs)</b> that implement vehicle functions.</li>
<li><b>RTE</b> (Runtime Environment) — generated code that connects SWCs to each other and to basic software. SWCs never call each other directly.</li>
<li><b>Basic Software (BSW)</b> — services (OS, communication, diagnostics, memory), ECU abstraction, and the <b>MCAL</b> (microcontroller abstraction layer) drivers.</li>
</ol>
<h3>Ports and runnables</h3>
<ul><li>SWCs communicate through <b>ports</b>: <b>sender–receiver</b> (data, e.g. vehicle speed) or <b>client–server</b> (function calls).</li>
<li>The code inside an SWC is organised into <b>runnables</b>, triggered by timing events (every 10 ms) or data events (new value received).</li></ul>
<p>👉 Connect ports and run SWCs in the <a href="#/sim/autosar">AUTOSAR Simulator</a>.</p>` }
    ],
    quiz:[
      { q:"Which layer connects SWCs to each other?", options:["MCAL","RTE","Application layer","Bootloader"], a:1, why:"All SWC communication goes through the RTE." },
      { q:"A sender–receiver port exchanges…", options:["Function calls","Data values","Electrical power","Flash images"], a:1, why:"Client–server is for calls; sender–receiver for data." },
      { q:"What triggers a runnable?", options:["Only the driver","RTE events such as timing or data received","A mechanical switch","Nothing; runnables never run"], a:1, why:"Runnables are activated by RTE events." }
    ]},
  { title:"Basic software and Adaptive",
    lessons:[
      { title:"The communication stack", html:`
<p>When an SWC writes vehicle speed to a port, BSW modules carry it onto the bus:</p>
<ol>
<li><b>COM</b> packs the signal into a PDU (protocol data unit) and handles timing.</li>
<li><b>PduR</b> (PDU router) sends it to the right bus interface — or to another bus, acting as a gateway.</li>
<li><b>CanIf</b> (CAN interface) passes it to the driver.</li>
<li><b>Can</b> driver (in the MCAL) writes it to the CAN controller hardware.</li>
</ol>
<p>Other key BSW modules: <b>Dcm</b> (diagnostic communication — handles UDS), <b>Dem</b> (diagnostic event manager — stores DTCs), <b>NvM</b> (non-volatile memory), <b>EcuM/BswM</b> (startup, shutdown and modes), <b>Os</b>.</p>
<p>All of it is configured in tools via <b>ARXML</b> files, then generated as C code.</p>` },
      { title:"Adaptive AUTOSAR", html:`
<p>Central computers run Linux or QNX, use multi-core processors and need to be updated often. <b>Adaptive AUTOSAR</b> was created for them.</p>
<table><tr><th></th><th>Classic</th><th>Adaptive</th></tr>
<tr><td>Language</td><td>C</td><td>C++14 and later</td></tr>
<tr><td>Configuration</td><td>Static, at build time</td><td>Partly dynamic at runtime</td></tr>
<tr><td>Communication</td><td>Signals over CAN/LIN/Ethernet</td><td>Services over Ethernet (SOME/IP)</td></tr>
<tr><td>OS</td><td>AUTOSAR OS</td><td>POSIX (e.g. Linux, QNX)</td></tr>
<tr><td>Updates</td><td>Full re-flash</td><td>Install individual applications</td></tr></table>
<p>Modern vehicles use both: Classic for zone controllers and safety ECUs, Adaptive for central computers.</p>` }
    ],
    quiz:[
      { q:"Which BSW module stores DTCs?", options:["Dcm","Dem","CanIf","PduR"], a:1, why:"The Diagnostic Event Manager manages fault memory." },
      { q:"Adaptive AUTOSAR applications are typically written in…", options:["C++","COBOL","Assembly only","Ladder logic"], a:0, why:"Adaptive uses C++ on POSIX operating systems." },
      { q:"AUTOSAR configuration is exchanged in which format?", options:["DBC","ARXML","CSV","PDF"], a:1, why:"ARXML is the AUTOSAR XML format." }
    ]}
],
"powertrain":[
  { title:"Combustion and transmission",
    lessons:[
      { title:"How a combustion engine works", html:`
<p>A four-stroke engine repeats four steps in each cylinder:</p>
<ol><li><b>Intake</b> — the piston moves down and draws in air (and fuel, in port injection).</li>
<li><b>Compression</b> — the piston moves up and compresses the mixture.</li>
<li><b>Power</b> — a spark (petrol) or the heat of compression (diesel) ignites it; expanding gas pushes the piston down.</li>
<li><b>Exhaust</b> — the piston pushes the burnt gas out.</li></ol>
<p>The crankshaft turns the up-and-down motion into rotation.</p>
<h3>The engine ECU</h3>
<p>The engine control unit reads air mass, crank position, oxygen content in the exhaust and pedal position, then calculates injection quantity and ignition timing up to thousands of times per second. Emissions systems — catalytic converters, particulate filters, exhaust gas recirculation — are controlled by it too.</p>
<p>Typical efficiency: about 30–40% of the fuel's energy reaches the crankshaft.</p>` },
      { title:"Transmissions", html:`
<p>Engines produce useful torque only in a limited speed range, so a <b>transmission</b> changes the ratio between engine and wheels.</p>
<ul><li><b>Manual</b> — driver selects gears with a clutch.</li>
<li><b>Torque-converter automatic</b> — planetary gear sets and a fluid coupling.</li>
<li><b>Dual-clutch (DCT)</b> — two clutches pre-select the next gear for very fast shifts.</li>
<li><b>CVT</b> — continuously variable ratio using a belt or chain.</li></ul>
<p>Electric motors deliver high torque from zero rpm over a wide speed range, so most EVs use a <b>single fixed reduction gear</b>.</p>` }
    ],
    quiz:[
      { q:"In which stroke does the expanding gas push the piston?", options:["Intake","Compression","Power","Exhaust"], a:2, why:"Combustion happens at the start of the power stroke." },
      { q:"Why do most EVs need only one gear?", options:["Motors produce torque across a wide speed range","EVs are slower","Law forbids gearboxes","Batteries are heavy"], a:0, why:"Electric motors have a very wide usable speed range." },
      { q:"A dual-clutch transmission shifts fast because…", options:["It has no gears","The next gear is pre-selected on the second clutch","It uses a belt","The driver shifts"], a:1, why:"One clutch opens while the other closes." }
    ]},
  { title:"Hybrid and electric drives",
    lessons:[
      { title:"Hybrid architectures", html:`
<ul>
<li><b>Mild hybrid (MHEV)</b> — a 48 V starter-generator assists the engine and recovers braking energy; cannot drive on electricity alone.</li>
<li><b>Full hybrid (HEV)</b> — can drive short distances electrically; battery charged only by the engine and braking.</li>
<li><b>Plug-in hybrid (PHEV)</b> — larger battery charged from the grid; typically 40–100 km of electric range.</li>
</ul>
<h3>Topologies</h3>
<ul><li><b>Parallel</b> — engine and motor can both drive the wheels.</li>
<li><b>Series</b> — the engine only drives a generator; the motor drives the wheels (range extender).</li>
<li><b>Power-split</b> — a planetary gear blends both paths continuously.</li></ul>
<p>A hybrid control unit decides every moment which source to use for the best efficiency.</p>` },
      { title:"Electric drive units", html:`
<p>An electric drive unit combines three parts:</p>
<ol><li><b>Inverter</b> — converts the battery's DC into three-phase AC and controls motor torque.</li>
<li><b>Electric motor</b> — usually a permanent-magnet synchronous motor (PMSM) for efficiency, or an induction motor or magnet-free design to avoid rare-earth materials.</li>
<li><b>Reduction gear and differential</b>.</li></ol>
<p>Drive-unit efficiency is often above 90%. In <b>regenerative braking</b>, the motor works as a generator and the inverter sends energy back to the battery.</p>
<p>👉 See how speed and temperature affect energy use in the <a href="#/sim/ev">EV Simulator</a>.</p>` }
    ],
    quiz:[
      { q:"Which hybrid cannot drive on electricity alone?", options:["Mild hybrid","Full hybrid","Plug-in hybrid","Battery EV"], a:0, why:"A 48 V mild hybrid only assists the engine." },
      { q:"What does the inverter do?", options:["Converts DC to AC to drive the motor","Charges the 12 V battery","Cools the cabin","Measures speed"], a:0, why:"The inverter creates the AC the motor needs and controls torque." },
      { q:"In a series hybrid, the engine…", options:["Drives the wheels directly","Only drives a generator","Is removed","Drives the air conditioning only"], a:1, why:"In series hybrids the motor alone drives the wheels." }
    ]}
],
"ev":[
  { title:"The battery",
    lessons:[
      { title:"Cells, modules and packs", html:`
<p>An EV battery is built in levels:</p>
<ul><li><b>Cell</b> — the basic electrochemical unit, ~3.2–3.7 V nominal. Formats: cylindrical, prismatic, pouch.</li>
<li><b>Module</b> — cells connected in series and parallel.</li>
<li><b>Pack</b> — modules plus cooling, contactors, fuses, the BMS and a crash-proof housing. <b>Cell-to-pack</b> designs skip modules to save space.</li></ul>
<p>Pack voltage = cells in series × cell voltage. 96 cells in series × 3.7 V ≈ 355 V ("400 V class"). 800 V systems use about twice as many cells in series and allow faster charging with lower current.</p>
<h3>Chemistries</h3>
<p><b>NMC</b> (nickel manganese cobalt): high energy density. <b>LFP</b> (lithium iron phosphate): cheaper, longer life, safer, but lower energy density and a flat voltage curve.</p>` },
      { title:"The Battery Management System", html:`
<p>The <b>BMS</b> keeps the battery safe and estimates its state.</p>
<ul>
<li><b>Measure</b>: every cell voltage, temperatures across the pack, pack current.</li>
<li><b>Protect</b>: open the contactors on over-voltage, under-voltage, over-current or over-temperature.</li>
<li><b>Balance</b>: equalise cell charge so the weakest cell does not limit the pack.</li>
<li><b>Estimate</b>: <b>SoC</b> (state of charge), <b>SoH</b> (state of health — remaining capacity vs new), and available power.</li>
<li><b>Insulation monitoring</b>: detect leakage between high voltage and the chassis.</li>
</ul>
<p>SoC estimation combines <b>coulomb counting</b> (integrating current) with model-based corrections such as a Kalman filter.</p>` }
    ],
    quiz:[
      { q:"108 cells in series at 3.7 V give roughly…", options:["40 V","400 V","3.7 kV","108 V"], a:1, why:"108 × 3.7 ≈ 400 V." },
      { q:"Which chemistry has a very flat voltage curve and long life?", options:["NMC","LFP","Lead-acid","NiMH"], a:1, why:"LFP is known for durability and a flat curve." },
      { q:"What does SoH describe?", options:["Current speed","Remaining capacity compared to new","Cabin temperature","Charging price"], a:1, why:"State of health tracks battery ageing." }
    ]},
  { title:"Charging and thermal management",
    lessons:[
      { title:"Charging", html:`
<ul>
<li><b>AC charging</b> (home, workplace) — 3.7–22 kW. The car's <b>on-board charger</b> converts AC to DC.</li>
<li><b>DC fast charging</b> — 50–350 kW and more. The station converts to DC and feeds the battery directly.</li>
</ul>
<h3>Standards</h3>
<p><b>CCS</b> (Combined Charging System) in Europe and North America, <b>NACS</b> increasingly in North America, <b>GB/T</b> in China, <b>CHAdeMO</b> in Japan.</p>
<h3>The charging curve</h3>
<p>Fast charging power is highest at low SoC and drops as the battery fills, to protect the cells. That is why "10 to 80%" is the usual quoted time. A cold battery charges slowly until it has been warmed.</p>` },
      { title:"Thermal management", html:`
<p>Lithium-ion cells work best at roughly <b>20–40 °C</b>.</p>
<ul><li>Too cold → less power, slow charging, risk of lithium plating.</li><li>Too hot → faster ageing and, in the extreme, thermal runaway.</li></ul>
<p>The thermal system uses liquid coolant loops through the pack, motor and power electronics, with a chiller and heater.</p>
<p>A <b>heat pump</b> moves heat instead of creating it, using two to three times less energy for cabin heating — a big range gain in winter.</p>
<p><b>Preconditioning</b> warms the battery on the way to a fast charger so it can accept full power on arrival.</p>
<p>👉 Turn on the heat pump in the <a href="#/sim/ev">EV Simulator</a> on a cold day and compare the range.</p>` }
    ],
    quiz:[
      { q:"In AC charging, who converts AC to DC?", options:["The charging station","The on-board charger in the car","The motor","The 12 V battery"], a:1, why:"AC charging relies on the car's on-board charger." },
      { q:"Why does fast-charging power drop near full?", options:["To protect the cells","The cable gets longer","The station runs out","It doesn't"], a:0, why:"Charging is tapered to limit voltage and heat at high SoC." },
      { q:"A heat pump saves energy because it…", options:["Moves heat rather than generating it","Uses petrol","Turns off the motor","Cools the battery"], a:0, why:"It moves several units of heat per unit of electricity." }
    ]}
],
"software":[
  { title:"Processes",
    lessons:[
      { title:"Automotive SPICE", html:`
<p><b>Automotive SPICE (ASPICE)</b> is a process assessment model. OEMs use it to judge how well a supplier develops software and systems.</p>
<ul>
<li>It describes processes such as <b>SYS.1–SYS.5</b> (system engineering), <b>SWE.1–SWE.6</b> (software requirements, architecture, detailed design, unit verification, integration, qualification), plus project management, configuration management and problem resolution.</li>
<li>Each process is rated at a <b>capability level 0–5</b>. Many OEMs require level 2 or 3.</li>
</ul>
<h3>Traceability</h3>
<p>A core ASPICE idea: every requirement must be traceable to design, to code and to the test that verifies it — and back again. Tools like Polarion, codeBeamer or DOORS manage these links.</p>` },
      { title:"Requirements engineering", html:`
<p>Good requirements are:</p>
<ul><li><b>Unambiguous</b> — one interpretation only.</li><li><b>Verifiable</b> — a test can prove it.</li><li><b>Atomic</b> — one requirement, one statement.</li><li><b>Traceable</b> — linked to its source and tests.</li></ul>
<h3>Example</h3>
<p>Bad: "The wipers shall react quickly to rain."</p>
<p>Good: "When the rain sensor reports intensity ≥ 3, the wiper ECU shall switch the wipers to speed 1 within 500 ms."</p>
<p>Requirements exist at stakeholder, system, software and hardware level, matching the left side of the V-model.</p>` }
    ],
    quiz:[
      { q:"Automotive SPICE is mainly used to…", options:["Write C code","Assess development process capability","Charge batteries","Design logos"], a:1, why:"ASPICE assesses process capability levels." },
      { q:"Which requirement is verifiable?", options:["The system shall be fast","The display shall be nice","The ECU shall respond within 100 ms","The software shall be good"], a:2, why:"Only that one has a measurable criterion." },
      { q:"Traceability links…", options:["Cars to owners","Requirements to design, code and tests","CAN IDs to colours","Engineers to salaries"], a:1, why:"Traceability connects every development artefact." }
    ]},
  { title:"Tools and delivery",
    lessons:[
      { title:"Model-based development", html:`
<p>Many control functions are designed in <b>MATLAB/Simulink</b> as block diagrams instead of hand-written code.</p>
<ol><li>Build a model of the controller and of the plant (the physical system).</li><li>Simulate them together — <b>Model-in-the-Loop (MIL)</b>.</li><li>Generate production C code automatically (e.g. Embedded Coder, TargetLink).</li><li>Test the generated code against the model — <b>Software-in-the-Loop (SIL)</b>.</li></ol>
<p>Benefits: engineers think in control-engineering terms, test early, and avoid hand-coding errors. Powertrain, chassis and battery functions are often model-based.</p>` },
      { title:"Version control, CI and OTA", html:`
<ul>
<li><b>Git</b> is now standard. Every change is reviewed (pull requests) before merging.</li>
<li><b>Continuous integration</b>: each change is built, statically analysed (MISRA, code metrics) and tested automatically — unit tests, SIL tests and often HIL tests overnight.</li>
<li><b>Configuration management</b> knows exactly which software version is in which vehicle variant.</li>
</ul>
<h3>Over-the-air updates</h3>
<p>Signed software packages are downloaded, verified and installed into an inactive memory bank, then activated at the next start, with rollback if anything fails. UN R156 requires a certified <b>software update management system</b>.</p>` }
    ],
    quiz:[
      { q:"MIL stands for…", options:["Motor In Line","Model-in-the-Loop","Memory Interface Layer","Main Ignition Logic"], a:1, why:"MIL simulates the model of the controller with a plant model." },
      { q:"What does CI do with every change?", options:["Prints it","Builds and tests it automatically","Deletes it","Sends it to customers"], a:1, why:"Continuous integration verifies each change automatically." },
      { q:"Which regulation covers software update management?", options:["UN R156","ISO 9001","OBD-II","SAE J1939"], a:0, why:"UN R156 sets requirements for software updates." }
    ]}
],
"testing":[
  { title:"Test levels",
    lessons:[
      { title:"Verification vs validation", html:`
<ul><li><b>Verification</b>: did we build the product <i>right</i>? Does it meet its requirements?</li>
<li><b>Validation</b>: did we build the <i>right</i> product? Does it do what the customer needs in real use?</li></ul>
<p>On the right side of the V-model:</p>
<ol><li><b>Unit tests</b> — single functions, often automated in CI.</li>
<li><b>Software integration tests</b> — components working together.</li>
<li><b>Software qualification tests</b> — the complete software against software requirements.</li>
<li><b>System integration and system tests</b> — the ECU with its hardware and network.</li>
<li><b>Vehicle validation</b> — in the real car, on test tracks and public roads, in hot and cold climates.</li></ol>` },
      { title:"MIL, SIL, HIL", html:`
<table><tr><th>Level</th><th>What runs</th><th>Typical use</th></tr>
<tr><td><b>MIL</b></td><td>The model, simulated</td><td>Early algorithm design</td></tr>
<tr><td><b>SIL</b></td><td>Generated or real code on a PC</td><td>Fast automated regression in CI</td></tr>
<tr><td><b>PIL</b></td><td>Code on the target processor</td><td>Timing and compiler effects</td></tr>
<tr><td><b>HIL</b></td><td>The real ECU, with a real-time simulator emulating the vehicle</td><td>Fault injection, network tests, diagnostics</td></tr></table>
<p>A <b>HIL bench</b> simulates sensors, loads and the rest of the network in real time, so the ECU "thinks" it is in a car. Testers can inject faults — broken wires, short circuits, missing CAN messages — safely and repeatably.</p>` }
    ],
    quiz:[
      { q:"Validation answers the question…", options:["Did we build it right?","Did we build the right product?","Is the code formatted?","Is it cheap?"], a:1, why:"Validation checks fitness for real use." },
      { q:"Which test level uses the real ECU and a real-time simulator?", options:["MIL","SIL","HIL","Unit test"], a:2, why:"Hardware-in-the-Loop runs the real ECU." },
      { q:"Fault injection like short circuits is safest on…", options:["Public roads","A HIL bench","A customer car","Paper"], a:1, why:"HIL allows repeatable, safe fault injection." }
    ]},
  { title:"Writing and automating tests",
    lessons:[
      { title:"Test specifications", html:`
<p>A test case contains:</p>
<ul><li><b>ID and linked requirement(s)</b></li><li><b>Preconditions</b> — e.g. ignition on, vehicle speed 0, doors closed</li><li><b>Steps</b> — actions with exact values</li><li><b>Expected results</b> — measurable, with tolerances and timing</li></ul>
<h3>Choosing test values</h3>
<ul><li><b>Equivalence classes</b> — one value represents a group that behaves the same.</li><li><b>Boundary values</b> — test at, just below and just above every limit (e.g. 129, 130 and 131 km/h for a 130 km/h threshold).</li><li><b>Negative tests</b> — invalid inputs, missing signals, wrong sequences.</li></ul>` },
      { title:"Test automation", html:`
<p>Thousands of tests run for every software release, so they are automated.</p>
<ul>
<li><b>CANoe / vTESTstudio</b> (Vector), <b>ECU-TEST</b> (tracetronic), <b>dSPACE AutomationDesk</b> and <b>Python</b> frameworks drive HIL benches and networks.</li>
<li>Tests run overnight; reports link results back to requirements.</li>
<li>A failed test leads to a ticket with logs and traces so developers can reproduce it.</li>
</ul>
<p>Python is the most useful general skill for a test engineer: scripting tests, parsing logs, automating reports.</p>
<p>👉 Practise analysing traces in the <a href="#/sim/can">CAN Bus Simulator</a>.</p>` }
    ],
    quiz:[
      { q:"For a 50 km/h threshold, boundary value testing uses…", options:["0 and 200 km/h","49, 50 and 51 km/h","Only 50 km/h","Random values"], a:1, why:"Test just below, at and just above the limit." },
      { q:"A negative test checks…", options:["Only valid inputs","Behaviour with invalid inputs or missing signals","Battery voltage below 0","The tester's mood"], a:1, why:"Negative tests check robustness." },
      { q:"Which language is most widely used to automate automotive tests?", options:["Python","COBOL","Fortran","Pascal"], a:0, why:"Python is common for test scripts and tooling." }
    ]}
]
};
Object.entries(L).forEach(([id, chapters]) => {
  const c = AX.courses.find(x => x.id === id);
  if (c) c.chapters = chapters;
});
})();
