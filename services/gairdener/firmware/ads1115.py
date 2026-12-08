"""
ads1115.py - minimal MicroPython driver for the ADS1115 16-bit ADC.

Single-shot readings on AIN0..AIN3 against ground, gain +/-4.096 V
(one bit = 0.125 mV). read_channel(ch) returns the millivolts at the ADC pin;
the caller multiplies by the ratio of its voltage divider to obtain the real
voltage.

Example:
    from machine import I2C, Pin
    import ads1115
    i2c = I2C(1, sda=Pin(6), scl=Pin(7), freq=100_000)
    adc = ads1115.ADS1115(i2c, addr=0x48)
    millivolts = adc.read_channel(0)
"""
import time

REG_CONVERSION = 0x00
REG_CONFIG = 0x01

# Bits of the configuration register (datasheet, "Config Register").
CFG_OS_SINGLE = 0x8000      # start one conversion
CFG_MUX_AIN0 = 0x4000       # AIN0 against ground
CFG_MUX_AIN1 = 0x5000
CFG_MUX_AIN2 = 0x6000
CFG_MUX_AIN3 = 0x7000
CFG_PGA_4_096 = 0x0200      # full scale +/-4.096 V
CFG_MODE_SINGLE = 0x0100
CFG_DR_128SPS = 0x0080
CFG_COMP_DISABLE = 0x0003

LSB_UV = 125                # microvolts per bit at +/-4.096 V
CHANNEL_MUX = (CFG_MUX_AIN0, CFG_MUX_AIN1, CFG_MUX_AIN2, CFG_MUX_AIN3)


class ADS1115:
    def __init__(self, i2c, addr=0x48):
        self.i2c = i2c
        self.addr = addr

    def _write_config(self, cfg):
        self.i2c.writeto(self.addr, bytes([REG_CONFIG, (cfg >> 8) & 0xFF, cfg & 0xFF]))

    def _read_conversion(self):
        self.i2c.writeto(self.addr, bytes([REG_CONVERSION]))
        raw = self.i2c.readfrom(self.addr, 2)
        value = (raw[0] << 8) | raw[1]
        if value & 0x8000:          # two's complement
            value -= 0x10000
        return value

    def read_channel(self, ch):
        """Returns the reading of AIN<ch> in millivolts (float)."""
        if ch not in (0, 1, 2, 3):
            raise ValueError("channel must be 0..3")
        cfg = (CFG_OS_SINGLE | CHANNEL_MUX[ch] | CFG_PGA_4_096
               | CFG_MODE_SINGLE | CFG_DR_128SPS | CFG_COMP_DISABLE)
        self._write_config(cfg)
        time.sleep_ms(10)           # one conversion at 128 samples per second takes 7.8 ms
        return self._read_conversion() * LSB_UV / 1000.0
