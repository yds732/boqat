# Hardware

Owner: Hardware and set lead.

| Part | Where it goes | Status |
| --- | --- | --- |
| Arcade button in a hollowed-out hardback | Uno | Not started |
| Wait Light: LED ring in a frosted jar | Uno | Not started |
| Speaker inside the cardboard supervisor | Laptop, by cable | Not started |
| Teacup servo for the sip line (optional) | Uno | Not started |
| Cordless Wait Light or door lamp (optional) | ESP32 | Not started |

- `uno/the_stall_uno/` is the Uno sketch. Open it in the Arduino IDE.
- Put an ESP32 sketch in `esp32/` only if we decide to use one.

## Serial messages (Uno and laptop)

Fill in these characters once they're decided, then use the same ones in `src/input/serial.ts`.

| Direction | Character | Meaning |
| --- | --- | --- |
| Uno → laptop | TBD | Button pressed |
| Laptop → Uno | TBD | Wait Light amber |
| Laptop → Uno | TBD | Wait Light green |
| Laptop → Uno | TBD | Wait Light off |
