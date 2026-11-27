# Circuit prompt guide

Specify the parts, pin assignments, and expected behavior. Describe shared ground and any series resistors or voltage dividers. Include what should happen at startup and how a person can check the result in Tinkercad. The [component catalog](parts.md) lists supported part names and terminals.

```text
Build an Arduino Uno circuit that [goal].
Use [parts and values]. Connect [signals and Arduino pins].
Power it from [supply] and connect the grounds. Use [resistors or divider].
At startup, [initial state]. When [input changes], [expected output].
In Tinkercad, verify [observable behavior]. Keep the sketch self-contained.
```

### Automatic street light with an LDR

> Build an Arduino Uno street light with a photoresistor, a 10 kΩ resistor, and one external yellow LED. Connect the photoresistor from 5 V to the divider midpoint and the 10 kΩ resistor from that midpoint to GND. Connect A0 only to the midpoint. Connect D9 through a 220 Ω resistor to the LED anode, and connect the cathode to GND. Turn the LED on below an A0 reading of 400 and off above 500 so it stays steady near the threshold. Print the ADC reading and LED state every 250 ms. I’ll change the photoresistor’s light level in Tinkercad and watch the LED and Serial Monitor.

### Three-LED traffic light

> Build an Arduino Uno traffic light with red on D10, yellow on D9, and green on D8. Give each LED its own 220 Ω series resistor and connect the cathodes to common GND. Start with red for 5 seconds, then green for 5 seconds, then yellow for 2 seconds, and repeat. Keep exactly one LED on at a time. Print each new phase to the Serial Monitor.

### Pushbutton-controlled LED

> Connect a pushbutton between D2 and GND. Use `INPUT_PULLUP`, so a pressed button reads LOW. Connect D13 to an external green LED through a 220 Ω resistor, with the cathode at GND. Leave the LED off at startup. Turn it on only while the button is held. Verify the LED while holding and releasing the button in the simulator.

### Ultrasonic parking sensor

> Use an HC-SR04 powered from 5 V and GND, with TRIG on D7 and ECHO on D6. Connect a piezo buzzer between D8 and GND. Measure distance four times per second, using a timeout for each echo. Below 20 cm, play short 1 kHz beeps. At or above 20 cm, or if there’s no echo, keep the buzzer quiet. Print the measured distance in centimetres. I’ll adjust the simulated target distance to check both behaviors.

The [example specifications](../examples/) show the JSON format used by the editor. See the [circuit specification reference](circuit-spec.md) for pin syntax and breadboard coordinates.
