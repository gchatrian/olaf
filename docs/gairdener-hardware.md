# Gairdener hardware

This guide describes the device that Gairdener waters with: a solar-powered
board built around a Raspberry Pi Pico 2 W. It reads two soil moisture sensors
and its own battery and panel voltages, opens and closes one latching valve,
and talks over Wi-Fi to the Gairdener service of Olaf.

Related guides:

- [gairdener-firmware.md](gairdener-firmware.md): the firmware of the device,
  its setup and the protocol it speaks.
- [gairdener.md](gairdener.md): the Gairdener service on the computer that runs
  Olaf.

## What you build

![The whole system](images/gairdener-system.png)

| Part | What it does |
|------|--------------|
| Power chain | A solar panel charges one Li-Ion cell through an MPPT charger. The cell supplies the rest of the circuit. |
| Valve driver | A boost converter raises the supply to 9 V and charges a capacitor; an H-bridge sends one short pulse to the valve, in one direction to open and in the other to close. A transistor switch powers the converter only while a pulse is prepared. |
| Soil sensors | Two capacitive probes, read by two analog inputs of the Pico. |
| Energy monitor | An ADS1115 converter reads the battery and panel voltages through two resistor dividers. Optional. |
| Carrier board | A perfboard with a socket for the Pico and screw terminals for the sensor cables. |

The valve is a latching (bistable) valve: a pulse moves it and it then keeps
its position without power. This is what makes battery operation possible, and
it has one consequence that the rest of the design takes into account: a valve
that loses power while open stays open.

The device does not sleep. The Pico stays connected to Wi-Fi so that a command
is obeyed at once.

## Bill of materials

| Part | Qty | Notes |
|------|----:|-------|
| Raspberry Pi Pico 2 W | 1 | With pin headers, or with two 1×20 male headers to solder. |
| Solar panel, 5 W, about 6 V | 1 | |
| CN3791 MPPT solar charger board for one Li-Ion cell | 1 | The board is sold in versions for different panel voltages: take the one for the voltage of the panel. |
| 18650 Li-Ion cell and holder | 1 | A cell with a protection circuit. |
| XL6009 boost converter module, adjustable | 1 | Set to 9 V. |
| Electrolytic capacitor, 2200 µF, 16 V or more | 1 | |
| L9110 H-bridge module | 1 | |
| S8550 transistor (PNP) | 1 | High-side switch. |
| S8050 transistor (NPN) | 1 | Driver of the switch. |
| Resistors 1 kΩ | 2 | For the switch. |
| Resistors 10 kΩ | 2 | For the switch. |
| Latching solenoid valve, 9 V DC, two wires | 1 | Pulse of 100 to 150 ms. |
| Capacitive soil moisture sensor v1.2 with its 3-wire cable | 2 | |
| ADS1115 module (16-bit ADC, I²C) | 1 | Energy monitor. |
| Resistors 100 kΩ, 1% | 4 | Energy monitor. |
| Perfboard, about 7 × 9 cm | 1 | Carrier board. |
| Female pin header 1×20, 2.54 mm | 2 | Socket of the Pico. |
| Screw terminal KF301-3P, 5.08 mm | 2 | One per soil sensor. |
| Three-conductor cable, 22 to 24 AWG | as needed | From the board to the sensors in the garden. |
| Adhesive-lined heat-shrink tube, hook-up wire, M3 standoffs | | |
| Weatherproof box | 1 | |

## Power chain

![Power supply](images/gairdener-power.png)

The panel is connected to the input of the charger board, the cell to its
battery terminals. The charger follows the maximum power point of the panel and
charges the cell. The rest of the circuit is supplied from the battery: from
the battery terminals of the charger board, which are joined to the cell. This
guide calls that supply the battery rail. It carries the voltage of the cell,
3.0 to 4.2 V; there is no regulated supply between the cell and the circuit.

The battery rail feeds two things:

- the Pico, through its VSYS pin (pin 39). The regulator on the Pico turns
  VSYS into the 3V3 output (pin 36), which powers the soil sensors and the
  ADS1115;
- the valve driver, through its transistor switch.

![The charger board](images/gairdener-charger.jpg)

The photo shows a CN3791 charger board: two connectors marked SOLAR IN on the
left for the panel, two connectors marked BAT on the right, and a row of solder
points marked VIN, GND, GND, BAT. The battery rail is taken from the BAT
points of the board, which carry the voltage of the cell; its ground from a GND
point. Boards from other makers are arranged differently: follow the markings
and the data sheet of the board in hand, and check the polarity of every
connector with a multimeter before plugging the cell in.

## Valve driver

![Valve driver](images/gairdener-valve.png)

From the battery rail to the valve:

1. **High-side switch.** An S8550 (PNP) sits between the battery rail and the
   input of the boost converter; an S8050 (NPN), driven by GP15, turns it on.
   GP15 low: the converter has no supply and the whole 9 V branch draws no
   current. The drawing shows the switch as one block. A usual way to build it:
   - GP15 to the base of the S8050 through 1 kΩ, and 10 kΩ from GP15 to ground,
     so that the switch stays off while the Pico starts;
   - emitter of the S8050 to ground; its collector to the base of the S8550
     through 1 kΩ;
   - 10 kΩ between the emitter and the base of the S8550;
   - emitter of the S8550 to the battery rail; its collector to the positive
     input of the XL6009.
2. **Boost converter.** The XL6009 module raises the supply to 9 V. Set its
   output with the trimmer before anything is connected to it: power the
   module alone, measure the output with a multimeter and turn the trimmer
   until it reads 9 V.
3. **Capacitor.** 2200 µF between the 9 V output and ground, with the negative
   lead (marked on the body) to ground. It stores the energy of the pulse, so
   that the pulse does not have to come through the converter and the switch.
4. **H-bridge.** The L9110 module is powered from the 9 V output. Its two
   inputs come from the Pico: IA from GP14 (open), IB from GP13 (close). Its
   two outputs go to the two wires of the valve. If the valve closes on "open"
   and opens on "close", exchange the two wires of the valve.

The grounds of all modules, of the charger board and of the Pico are joined.

The firmware fires the valve with the same sequence in both directions:

| Step | Action | Default |
|------|--------|---------|
| 1 | GP15 high: the converter starts and charges the capacitor | |
| 2 | Wait (pre-charge) | 10 000 ms |
| 3 | GP14 or GP13 high: pulse on the coil | 120 ms |
| 4 | GP14 or GP13 low, then a short pause | 50 ms |
| 5 | GP15 low: the converter is off | |

The pre-charge needs at least one second; the default leaves a wide margin.
The two inputs of the bridge are never high together: that would short-circuit
the bridge. The three times can be changed in `settings.py` (see the firmware
guide).

## Soil sensors

![Soil moisture sensors](images/gairdener-soil.png)

Capacitive sensors measure through their coating, with no current in the soil:
they do not corrode the way two-prong resistive probes do. Each sensor has three
wires:

| Wire of the sensor | Usual color | Goes to |
|--------------------|-------------|---------|
| VCC | red | 3V3 OUT of the Pico (pin 36) |
| GND | black | ground |
| AOUT | yellow (blue on some sensors) | GP26 (pin 31) for sensor 1, GP27 (pin 32) for sensor 2 |

Check the colors with a multimeter: they are not the same on every sensor.

The Pico reads each output as a number from 0 to 65535. A higher number means
drier soil. Typical values of this sensor are 43 000 to 55 000 in dry air and
17 000 to 22 000 in water. The firmware turns the number into a percentage with
the two values of the calibration:

```
percent = (dry - raw) × 100 / (dry - wet), kept between 0 and 100
```

Both sensors are powered all the time, about 5 mA each.

### Calibration

Each sensor is calibrated once it is wired, with the commands `k1` and `k2` of
the bench menu: one reading in dry air, one in water. The procedure is in the
[firmware guide](gairdener-firmware.md#8-calibrating-the-soil-sensors). Calibrate
after the protective coating is applied, because the coating shifts the
readings, and again every four to six months.

### In the garden

- Protect the electronics at the top of the sensor (the part with the
  components and the connector) with adhesive-lined heat-shrink tube, liquid
  electrical tape or clear nail varnish. Only the blade below the line stays
  bare.
- Push the blade into the soil for 8 to 12 cm, with the soil pressed against
  it: an air gap reads as dry soil.
- Keep the sensor 15 to 20 cm away from a drip emitter, otherwise it reads the
  drop and not the soil.
- For a sensor one to three meters from the board, replace the short cable
  with a three-conductor cable of 22 to 24 AWG. Either crimp a JST-PH 2.0 mm
  three-pin plug on the long cable, so that a sensor can be exchanged without
  rewiring, or solder the long cable to the short one a few centimeters from
  the sensor. Seal every joint with adhesive-lined heat-shrink tube.
- An input with no sensor reads a drifting value, typically between 12 000 and
  25 000. To tell a sensor from an open input, hold the blade between two
  fingers and measure again: the value of a connected sensor drops clearly.

## Energy monitoring

![Energy monitoring](images/gairdener-energy.png)

The ADS1115 reads two voltages, each through a divider of two equal 100 kΩ
resistors that halves it:

| Input of the ADS1115 | Reads | Taken from |
|----------------------|-------|------------|
| A0 | half of the battery voltage | the positive terminal of the cell (the battery rail) |
| A1 | half of the panel voltage | the positive wire of the panel, before the charger |

| Pin of the ADS1115 | Goes to |
|--------------------|---------|
| VDD | 3V3 OUT of the Pico (pin 36) |
| GND | ground |
| SDA | GP6 (pin 9) |
| SCL | GP7 (pin 10) |
| ADDR | ground (address 0x48) |

The two I²C lines need pull-up resistors to 3V3, 4.7 kΩ to 10 kΩ each. Most
ADS1115 modules carry them; with a bare chip, add them.

The firmware uses the range of ±4.096 V, where one step is 0.125 mV, and
doubles the result to undo the divider. The battery voltage is measured by the
ADS1115 through its divider on the cell.

The energy monitor is optional. Without it, set `ENERGY_MONITOR = False` in
`settings.py`; the device then sends no voltages, and the checks that depend
on the battery voltage (in the service and in the failsafe of the device) do
not apply.

## Carrier board

The Pico sits in a socket, so that it can be taken out without soldering.

1. If the Pico has no headers, solder two 1×20 male headers under it.
2. On the perfboard, solder two 1×20 female headers seven holes apart
   (17.78 mm between their center lines). Solder the corner pins first, plug
   the Pico in to check the fit, then solder the rest. Leave two or three free
   holes around the Pico to get a finger under it.
3. Run a 3V3 rail from pin 36 and a ground rail from pin 38 along two rows.
4. Place the two KF301-3P terminals at an edge, wire entry facing outward.
   Use the same order on both: VCC, GND, SIG.
5. Wire under the board: the 3V3 rail to VCC of both terminals, the ground
   rail to GND of both, pin 31 (GP26) to SIG of terminal 1, pin 32 (GP27) to
   SIG of terminal 2.
6. Before power is applied, check with a multimeter:
   - 3V3 rail to VCC of both terminals: connected;
   - ground rail to GND of both terminals: connected;
   - pin 31 to SIG of terminal 1, pin 32 to SIG of terminal 2: connected, and
     neither connected to 3V3 or to ground;
   - 3V3 rail to ground rail: not connected.

Keep the wires between the Pico, the boost converter and the H-bridge short.
Standoffs under the perfboard keep it from bending when the Pico is pulled out.

## Pin table

These are the defaults of the firmware. Every assignment can be changed in
`settings.py`.

| Pico pin | Name | Connected to |
|---------:|------|--------------|
| 39 | VSYS | battery rail |
| 38 | GND | common ground |
| 36 | 3V3 OUT | VCC of the soil sensors, VDD of the ADS1115 |
| 20 | GP15 | transistor switch of the boost converter (high = on) |
| 19 | GP14 | L9110 input IA: opening pulse |
| 17 | GP13 | L9110 input IB: closing pulse |
| 31 | GP26 (ADC0) | output of soil sensor 1 |
| 32 | GP27 (ADC1) | output of soil sensor 2 |
| 9 | GP6 (I²C1 SDA) | SDA of the ADS1115 |
| 10 | GP7 (I²C1 SCL) | SCL of the ADS1115 |

## Safety notes

**Water**

- A latching valve keeps its position without power. The firmware closes the
  valve at every start, limits every opening in time and closes it again by
  itself, but a device that loses power while its valve is open cannot close
  it. Install the valve where water that runs for hours does no damage, or put
  a mechanical limit before it (a tap timer, a flow limiter, a tank instead of
  the mains).
- Before the device is left alone, open and close the valve with water under
  pressure and watch it, and calibrate the soil sensors. A device that cannot
  reach the service for a day waters on its own, and it decides on the
  moisture percentage, which is only as good as the calibration; the
  [firmware guide](gairdener-firmware.md#failsafe-watering-without-the-service)
  describes that rule and how to change it or turn it off.
- Mount the electronics in a weatherproof box, above the ground, with the
  cables entering from below so that water runs off them and not into the box.

**Battery**

- Use a cell with a protection circuit. Check the polarity of the holder and
  of the charger connector before the cell is inserted, and insert the cell
  last.
- Never short the cell and never charge it below 0 °C. Keep the box out of
  direct sun where possible: a closed box in the sun gets hot.
- **Never USB and the cell together.** A USB cable must never be plugged into
  the Pico while it sits on the carrier board with the cell connected. The
  Pico passes the USB voltage on to its VSYS pin, and from there it reaches
  the battery rail and the cell. Before a USB cable is plugged in, take the
  Pico out of its socket, or disconnect the cell. The
  [firmware guide](gairdener-firmware.md#usb-and-the-cell) says, for every
  step that uses USB, where the Pico is and what is disconnected.

**Electricity**

- Everything in this guide works at 9 V or less. Nothing is connected to mains
  voltage.
