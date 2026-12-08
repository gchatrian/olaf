"""
settings_template.py - optional settings of one Gairdener device.

A device needs no settings.py: it is set up through its setup page and keeps
what it needs in config.json. A settings.py serves two purposes:

  - setting the device up by hand, without the setup page: fill in the first
    six values;
  - changing the behavior, the pins or the timings: leave DEVICE_NAME empty and
    change the values further down.

To use it: copy this file to "settings.py", edit it, and copy settings.py to
the Pico beside main.py. Values that are left out keep the defaults shown here.

When config.json holds a complete setup (a device paired through the setup
page), that setup is used and the first six values below are ignored.

A settings.py that is filled in holds the Wi-Fi password and the password of
the device: keep it out of any repository and do not share it.
"""

# --- Setup by hand (leave DEVICE_NAME empty to use the setup page) -----------

# Name of this device: the name given to "olaf gairdener device add --manual".
# 2-24 characters, lowercase letters, digits and hyphens, starting with a
# letter. It is the first part of every MQTT topic and the MQTT user name.
DEVICE_NAME = ""

# Wi-Fi network the Pico joins (2.4 GHz).
WIFI_SSID = ""
WIFI_PASSWORD = ""

# Address and port of the computer that runs Olaf, as shown when the device was
# added to the service. With an empty address the device asks the local network
# where the service is.
BROKER = ""
PORT = 1883

# Password of this device, shown once when the device was added to the service.
PASSWORD = ""

# --- Behavior ----------------------------------------------------------------

# True: after power-on the device connects and works on its own.
# False: it stays at the bench menu on the USB console.
AUTOSTART = True

# The valve is closed once at every start, because the device cannot know in
# which position a latching valve was left.
CLOSE_AT_BOOT = True

# Longest time the valve stays open, in seconds, whatever was asked.
MAX_OPEN_S = 600

# Hardware watchdog: restarts the board when the program stops responding for
# about 8 seconds. Read the firmware guide before turning it on.
USE_WATCHDOG = False

# --- Hardware: change only if the board is wired differently ------------------

# Valve driver.
PIN_BOOST_EN = 15       # GP15: high-side switch that powers the boost converter
PIN_OPEN = 14           # GP14: H-bridge input IA (opening pulse)
PIN_CLOSE = 13          # GP13: H-bridge input IB (closing pulse)
PRECHARGE_MS = 10000    # time the boost converter runs before the pulse
PULSE_MS = 120          # length of the pulse on the coil (typical 100-150 ms)
SETTLE_MS = 50          # pause between the end of the pulse and boost off

# Soil moisture sensors: one ADC pin and one name per sensor, in the same order.
# A name is 1-16 characters: lowercase letters and digits, starting with a letter.
SOIL_PINS = (26, 27)    # GP26 = ADC0, GP27 = ADC1
SOIL_NAMES = ("soil1", "soil2")
SOIL_SAMPLES = 8        # readings averaged for one measurement
SOIL_INTER_MS = 2       # pause between two readings

# Energy monitor: ADS1115 on I2C, battery on A0 and panel on A1, each through a
# divider. Set ENERGY_MONITOR to False when the chip is not fitted.
ENERGY_MONITOR = True
I2C_ID = 1
I2C_SDA = 6             # GP6
I2C_SCL = 7             # GP7
ADS1115_ADDRESS = 0x48  # ADDR pin to ground
DIVIDER_RATIO = 2.0     # two equal resistors: the ADC sees half of the voltage
