# Grove PWM Input

The Seeed XIAO ESP32-C6 reads a Grove potentiometer and drives a 1 kHz, 10-bit PWM output. The device serves its configurator over its own Wi-Fi network. The saved curve runs whenever the controller is powered, including when no browser is connected.

## Wiring

| Shield port | XIAO pin | Connection |
| --- | --- | --- |
| Grove 0/1 | D0 / GPIO0 | Potentiometer SIG. Use the port's 3.3 V and GND. |
| Grove 8/9 | D8 / GPIO19 | Active-high PWM to the MOSFET module's SIG through a non-inverting 3.3 V to 5 V logic buffer. |

D1 and D9 are unused. On these Grove modules, the yellow wire carries SIG and the white wire is unused. [XIAO pin map](https://wiki.seeedstudio.com/xiao_esp32c6_getting_started/) · [Grove Shield](https://wiki.seeedstudio.com/Grove-Shield-for-Seeeduino-XIAO-embedded-battery-management-chip/)

1. Power the MOSFET module's Grove VCC from regulated 5 V. Isolate its red VCC lead from the shield's 3.3 V Grove rail. Tie the XIAO, buffer, MOSFET and load-supply grounds together.
2. Use a 5 V buffer with a 3.3 V-compatible input, such as a 74AHCT1G125 with OE tied low. Add a 10 kΩ pull-down at the buffer input to hold SIG low during reset.
3. Connect the separate 12 V supply to the MOSFET module's VIN/GND screw terminal and the resistive load to VOUT/GND. Seeed's wiring instructions specify **less than 2 A** at VIN. If the load reaches 2 A, use a switching module rated above that current. [Seeed MOSFET wiring and ratings](https://wiki.seeedstudio.com/Grove-MOSFET/#hardware) · [TI buffer datasheet](https://www.ti.com/lit/ds/symlink/sn74ahct1g125.pdf)

## Flash and configure

1. Connect the XIAO over USB with load power disconnected. Run `pio run -t upload` from this directory. The web page is embedded in the firmware, so the upload includes it.
2. Join Wi-Fi **Grove-PWM** with password **GrovePWM-7k4m2q**. If your phone warns about internet access, choose to stay connected. Open **http://192.168.4.1/**.
3. Move the knob to each end of its travel. Set the **Lower limit** and **Upper limit** from the live ADC reading or type the limits. The default curve holds 0% below 80 ADC and 100% above 3960 ADC.
4. Drag control points or enter ADC and duty values under **Control point**. The curve interpolates linearly between points and holds the nearest endpoint outside the limits.
5. Select **Save curve** to apply the mapping and store it across reboots. The telemetry shows the applied duty, and the white marker tracks the knob's ADC position on the displayed curve.

Edit `include/settings.h` before flashing to change the fixed access-point credentials or PWM frequency. The credentials in this repository are public defaults.

## Forum image

[Download the configurator PNG](docs/configurator.png). It shows the embedded interface with sample readings. Open `web/index.html` directly in a browser to interact with the same preview.
