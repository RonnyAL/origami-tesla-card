# Charging cable

The **Charge cable connected** entity controls whether the plug and cable are visible. **Charging state** supplies the cable's status effect. **Charge port door** opens the lid independently. Plugging in also opens the lid. Selecting a camera preset keeps the current connection state.

## Configure a vehicle

Select the vehicle's Tesla Fleet device in the card editor to discover its cable connection and charging state. Select **EU** for an IEC connector or **CCS** for the CCS connector if the installed pack offers it. With **Auto**, an EU plate prefers the pack's EU cable and a US plate prefers its US cable. When the preferred variant is absent, the card uses an available pack cable.

To choose the entities yourself, map the physical connection and charge status from the same vehicle inside the renderer card's configuration. Replace the example entity IDs with the ones listed for your vehicle in Home Assistant.

```yaml
type: custom:origami-tesla-card
plate: eu
cable: auto
entities:
  charge_cable: binary_sensor.example_vehicle_cable_connected
  charging: sensor.example_vehicle_charging_state
  charge_port: cover.example_vehicle_charge_port
```

Explicit entity selections override device discovery. If both selected entities show `unavailable`, check the corresponding vehicle's **Tesla Fleet** entities in Home Assistant's States view. Select the working Fleet cable and charging entities in the renderer configuration, or remove those explicit selections and choose the Fleet device. Opening the lid alone shows an empty port.

| Connection reading | Charging reading | Cable |
| --- | --- | --- |
| Connected | Charging or starting | Visible with moving green light |
| Connected | Complete | Visible with steady green light |
| Connected | Stopped or no power | Visible with an amber pulse |
| Connected | Scheduled, paused, idle or unavailable | Visible without a moving charge indication |
| Disconnected | Any, including a stale charging reading | Hidden |
| Missing or unavailable | Charging, starting, complete, stopped, no power, scheduled or paused | Visible from the session state |
| Missing or unavailable | Idle, disconnected or unavailable | Hidden |

Connection accepts Home Assistant binary states, text such as `connected` or `plugged_in`, and connector types such as `IEC`, `CCS` and `NACS`. A Fleet cable-type sensor can report `<invalid>` when unplugged. For a custom sensor, set the exact connected values in `states.charge_cable.on`. Use `states.charging.waiting` for additional session values that specifically indicate a plugged vehicle awaiting power.

```yaml
states:
  charge_cable:
    on: [inserted, latched]
  charging:
    waiting: [scheduled, paused, awaiting_tariff]
```

## Check the mock harness

Toggle the cable entity on, then cycle the charging sensor through charging, complete, stopped, scheduled and idle. Change between the parked and charging camera presets and unplug with the lid open. To exercise a text connector, add `connector_sensor=1` to the harness URL and cycle the development connector sensor through IEC, CCS and disconnected. The `cable` setting independently selects the physical mesh supplied by the pack.
