# @namzu/computer-use

## 4.14.0

### Minor Changes

- a7a37dc: On Linux with an X11 display, computer use no longer needs the `maim` program to take screenshots. The driver now reads the screen over the X protocol itself (honouring `DISPLAY` and `XAUTHORITY`) and uses `maim` only when you ask for it. `xdotool` is still needed for mouse and keyboard input.

## 4.13.2

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- f3325f4: The Windows helper download address and the folder-trust help link point at github.com/bahadirarda/namzu, and the Desktop updater accepts an environment GitHub feed only for `bahadirarda/namzu`. Nothing is downloaded or changed for existing installs.
