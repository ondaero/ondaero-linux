// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 zickrian

//! The batteries UPower knows besides the laptop's own: a mouse, keyboard, headset or controller on a receiver or a
//! cable. The kernel's drivers read them; nothing is asked of a device here. Bluetooth ones BlueZ tells of are left
//! to bluetooth.rs.

use std::collections::{HashMap, HashSet};

use futures_util::StreamExt;
use ondaero_core::battery::DeviceBatteries;
use serde::Serialize;
use zbus::fdo::PropertiesProxy;
use zbus::message::Type as MessageType;
use zbus::names::InterfaceName;
use zbus::object_server::InterfaceRef;
use zbus::zvariant::{OwnedObjectPath, OwnedValue};
use zbus::{Connection, MatchRule, MessageStream};

use super::{BluetoothDevice, SystemEvent, SystemService, publish, settled};

const UPOWER: &str = "org.freedesktop.UPower";
const PATH: &str = "/org/freedesktop/UPower";
const DEVICE: &str = "org.freedesktop.UPower.Device";

/// What of a device is shown; a change to anything else (the time it was read) is not looked at.
const READ: [&str; 6] = [
    "IsPresent",
    "State",
    "Percentage",
    "BatteryLevel",
    "Model",
    "Serial",
];

/// A device with a battery of its own; `path` is its UPower object.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PoweredDevice {
    pub path: String,
    pub name: String,
    /// Freedesktop icon name, e.g. "input-mouse".
    pub icon: &'static str,
    /// A percentage the device gave; none when it says only a level, or nothing.
    pub battery: Option<u8>,
    /// "critical", "low", "normal", "high" or "full", when that is all it says.
    pub level: Option<&'static str>,
    pub charging: bool,
    /// UPower knows its state now: false while it sleeps or is off, its battery then the last one read.
    pub now: bool,
    /// Its Bluetooth address, to know it from one BlueZ lists too.
    pub address: Option<String>,
}

/// Follows UPower's devices, with an alert as one's battery goes low, until the bus closes.
pub async fn watch(system: Connection, iface: InterfaceRef<SystemService>) -> anyhow::Result<()> {
    let rule = |interface: &'static str| {
        MatchRule::builder()
            .msg_type(MessageType::Signal)
            .sender(UPOWER)?
            .interface(interface)?
            .path_namespace(PATH)
            .map(|rule| rule.build())
    };
    let came_or_went = MessageStream::for_match_rule(rule(UPOWER)?, &system, None).await?;
    let changed =
        MessageStream::for_match_rule(rule("org.freedesktop.DBus.Properties")?, &system, None)
            .await?
            .filter(|message| {
                let shown = message.as_ref().is_ok_and(|message| {
                    let header = message.header();
                    let path = header.path().map(|path| path.as_str()).unwrap_or_default();
                    is_other(path)
                        && message
                            .body()
                            .deserialize::<(String, HashMap<String, OwnedValue>, Vec<String>)>()
                            .is_ok_and(|(_, now, stale)| {
                                !stale.is_empty() || now.keys().any(|key| READ.contains(&&**key))
                            })
                });
                std::future::ready(shown)
            });
    let mut changes = futures_util::stream::select(came_or_went, changed);
    let mut lows = DeviceBatteries::default();
    let mut before: HashMap<String, PoweredDevice> = HashMap::new();

    loop {
        let paths: Vec<OwnedObjectPath> = system
            .call_method(Some(UPOWER), PATH, Some(UPOWER), "EnumerateDevices", &())
            .await?
            .body()
            .deserialize()?;
        let mut devices = Vec::new();
        for path in paths.iter().filter(|path| is_other(path.as_str())) {
            // One that goes while it is read must not cost us the others.
            if let Ok(Some(device)) = read_device(&system, path).await {
                devices.push(device);
            }
        }
        let here: HashSet<&str> = devices.iter().map(|device| device.path.as_str()).collect();
        for gone in before.keys().filter(|path| !here.contains(path.as_str())) {
            lows.forget(gone);
        }
        let events: Vec<SystemEvent> = devices
            .iter()
            .filter_map(|device| {
                let was = before.get(&device.path)?;
                let percent = low(&mut lows, was, device)?;
                Some(SystemEvent::BluetoothLow {
                    device: BluetoothDevice {
                        path: device.path.clone(),
                        name: device.name.clone(),
                        icon: device.icon.into(),
                        battery: Some(percent),
                    },
                })
            })
            .collect();
        before = devices
            .iter()
            .map(|device| (device.path.clone(), device.clone()))
            .collect();
        publish(&iface, |state| state.devices = devices, None).await;
        for event in events {
            publish(&iface, |_| (), Some(event)).await;
        }
        if !settled(&mut changes).await {
            return Ok(());
        }
    }
}

/// Not the laptop's own battery, its charger, or UPower's view of all of them.
fn is_other(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or_default();
    path.contains("/devices/")
        && name != "DisplayDevice"
        && !name.starts_with("battery_BAT")
        && !name.starts_with("line_power")
}

async fn read_device(
    system: &Connection,
    path: &OwnedObjectPath,
) -> zbus::Result<Option<PoweredDevice>> {
    let all = PropertiesProxy::builder(system)
        .destination(UPOWER)?
        .path(path.clone())?
        .build()
        .await?
        .get_all(InterfaceName::from_static_str_unchecked(DEVICE))
        .await?;
    Ok(read(path.as_str(), &all))
}

/// A device as UPower describes it; none for what is not a device of its own here.
fn read(path: &str, all: &HashMap<String, OwnedValue>) -> Option<PoweredDevice> {
    let text = |key: &str| {
        all.get(key)
            .and_then(|v| String::try_from(v.try_clone().ok()?).ok())
            .map(|text| text.trim().to_owned())
            .filter(|text| !text.is_empty())
    };
    let number = |key: &str| all.get(key).and_then(|v| u32::try_from(v).ok());
    let yes = |key: &str| all.get(key).and_then(|v| bool::try_from(v).ok());

    // The computer runs on it (a second battery, a UPS), or BlueZ tells of it.
    if yes("PowerSupply") == Some(true)
        || text("NativePath").is_some_and(|native| native.starts_with("/org/bluez/"))
    {
        return None;
    }
    let (icon, kind) = kind(number("Type")?)?;
    let state = number("State").unwrap_or(0);
    let level = level(number("BatteryLevel").unwrap_or(0));
    let present = yes("IsPresent") != Some(false);
    let percent = all
        .get("Percentage")
        .and_then(|v| f64::try_from(v).ok())
        .filter(|percent| (0.0..=100.0).contains(percent))
        .map(|percent| percent.round() as u8)
        // UPower keeps a 0 for what it has not read.
        .filter(|&percent| percent > 0 || state != 0);
    Some(PoweredDevice {
        path: path.to_owned(),
        name: text("Model")
            .or_else(|| text("Vendor"))
            .unwrap_or_else(|| kind.into()),
        icon,
        // With a level, UPower's percentage is one it made up from it.
        battery: percent.filter(|_| present && level.is_none()),
        level: level.filter(|_| present),
        charging: state == 1,
        now: state != 0,
        address: text("Serial")
            .map(|serial| serial.to_uppercase())
            .filter(|serial| is_address(serial)),
    })
}

/// UPower's kinds of device that are shown: the icon, and what one without a name is called.
fn kind(kind: u32) -> Option<(&'static str, &'static str)> {
    Some(match kind {
        5 => ("input-mouse", "Mouse"),
        6 => ("input-keyboard", "Keyboard"),
        12 => ("input-gaming", "Game controller"),
        13 => ("input-tablet", "Pen"),
        14 => ("input-touchpad", "Touchpad"),
        17 => ("audio-headset", "Headset"),
        18 => ("audio-speakers", "Speaker"),
        19 | 21 => ("audio-headphones", "Headphones"),
        _ => return None,
    })
}

/// UPower's battery level, for a device that says no percentage (0 not known, 1 it says one).
fn level(level: u32) -> Option<&'static str> {
    Some(match level {
        3 => "low",
        4 => "critical",
        6 => "normal",
        7 => "high",
        8 => "full",
        _ => return None,
    })
}

fn is_address(serial: &str) -> bool {
    serial.len() == 17
        && serial
            .split(':')
            .all(|part| part.len() == 2 && part.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// The level to warn of, if `now` went under one: never from a last reading, while it charges, or for a device
/// BlueZ may warn of itself.
fn low(lows: &mut DeviceBatteries, was: &PoweredDevice, now: &PoweredDevice) -> Option<u8> {
    let (before, percent) = (was.battery?, now.battery?);
    if !now.now || now.charging || now.address.is_some() {
        return None;
    }
    lows.reading(&now.path, before, percent)?;
    Some(percent)
}

#[cfg(test)]
mod tests {
    use zbus::zvariant::Value;

    use super::*;

    fn told(more: &[(&str, Value<'static>)]) -> HashMap<String, OwnedValue> {
        let mut all: HashMap<String, OwnedValue> = HashMap::new();
        for (key, value) in [
            ("Type", Value::from(5u32)),
            ("NativePath", Value::from("hidpp_battery_0")),
            ("Model", Value::from("MX Master 3")),
            ("Serial", Value::from("4b-5c-6d")),
            ("PowerSupply", Value::from(false)),
            ("IsPresent", Value::from(true)),
            ("State", Value::from(2u32)),
            ("BatteryLevel", Value::from(1u32)),
            ("Percentage", Value::from(55.0f64)),
        ]
        .iter()
        .chain(more)
        {
            all.insert((*key).into(), value.try_to_owned().unwrap());
        }
        all
    }

    fn device(more: &[(&str, Value<'static>)]) -> PoweredDevice {
        read("/org/freedesktop/UPower/devices/mouse_1", &told(more)).unwrap()
    }

    #[test]
    fn a_mouse_on_a_receiver_has_its_name_and_percentage() {
        let mouse = device(&[]);
        assert_eq!(
            (mouse.name.as_str(), mouse.icon),
            ("MX Master 3", "input-mouse")
        );
        assert_eq!((mouse.battery, mouse.level), (Some(55), None));
        assert!(mouse.now && !mouse.charging);
        assert_eq!(mouse.address, None);
        assert_eq!(device(&[("Model", Value::from(" "))]).name, "Mouse");
    }

    #[test]
    fn a_level_is_no_percentage() {
        let pad = device(&[
            ("BatteryLevel", Value::from(3u32)),
            ("Percentage", Value::from(10.0f64)),
        ]);
        assert_eq!((pad.battery, pad.level), (None, Some("low")));
    }

    #[test]
    fn a_zero_is_told_only_while_the_device_is_heard() {
        let zero = ("Percentage", Value::from(0.0f64));
        assert_eq!(device(std::slice::from_ref(&zero)).battery, Some(0));
        let asleep = device(&[zero, ("State", Value::from(0u32))]);
        assert_eq!((asleep.battery, asleep.now), (None, false));
        // Its last level stays, said to be the last.
        let asleep = device(&[("State", Value::from(0u32))]);
        assert_eq!((asleep.battery, asleep.now), (Some(55), false));
        assert_eq!(device(&[("IsPresent", Value::from(false))]).battery, None);
        assert_eq!(
            device(&[("Percentage", Value::from(f64::NAN))]).battery,
            None
        );
    }

    #[test]
    fn what_is_told_elsewhere_or_is_no_device_is_left_out() {
        for other in [
            ("PowerSupply", Value::from(true)),
            (
                "NativePath",
                Value::from("/org/bluez/hci0/dev_AA_BB_CC_DD_EE_FF"),
            ),
            ("Type", Value::from(2u32)),
            ("Type", Value::from(8u32)),
        ] {
            assert_eq!(read("/x", &told(&[other])), None);
        }
        let devices = "/org/freedesktop/UPower/devices";
        for own in ["DisplayDevice", "battery_BAT0", "line_power_AC"] {
            assert!(!is_other(&format!("{devices}/{own}")));
        }
        assert!(is_other(&format!("{devices}/mouse_hidpp_battery_0")));
        assert!(is_other(&format!("{devices}/battery_hidpp_battery_0")));
    }

    #[test]
    fn a_low_battery_is_warned_of_once_and_only_from_a_reading_of_now() {
        let at = |percent: f64, state: u32| {
            device(&[
                ("Percentage", Value::from(percent)),
                ("State", Value::from(state)),
            ])
        };
        let mut lows = DeviceBatteries::default();
        assert_eq!(low(&mut lows, &at(21.0, 2), &at(19.0, 0)), None);
        assert_eq!(low(&mut lows, &at(21.0, 2), &at(19.0, 1)), None);
        assert_eq!(low(&mut lows, &at(21.0, 2), &at(19.0, 2)), Some(19));
        assert_eq!(low(&mut lows, &at(19.0, 2), &at(18.0, 2)), None);
        let mut bluetooth = at(9.0, 2);
        bluetooth.address = Some("AA:BB:CC:DD:EE:FF".into());
        assert_eq!(low(&mut lows, &at(12.0, 2), &bluetooth), None);
    }

    #[test]
    fn only_a_bluetooth_address_is_passed_on() {
        let serial = |serial: &'static str| device(&[("Serial", Value::from(serial))]).address;
        assert_eq!(
            serial("aa:bb:cc:dd:ee:0f").as_deref(),
            Some("AA:BB:CC:DD:EE:0F")
        );
        assert_eq!(serial("SN-12345-67890-AB"), None);
    }
}
