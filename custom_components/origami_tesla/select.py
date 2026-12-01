"""Camera override for dashboard controls and automations."""

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.restore_state import RestoreEntity


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    """Expose one camera selector per integration entry."""
    async_add_entities([CameraSelect(entry.entry_id)])


class CameraSelect(SelectEntity, RestoreEntity):
    """Select the camera preset rendered by the card."""

    _attr_name = "Origami Tesla Camera"
    _attr_icon = "mdi:camera-control"
    _attr_options = ["default", "parked", "top_down", "drive", "drive_reverse", "charging", "climate"]
    _attr_current_option = "default"

    def __init__(self, entry_id: str) -> None:
        self._attr_unique_id = f"{entry_id}-camera"

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        state = await self.async_get_last_state()
        if state is not None and state.state in self.options:
            self._attr_current_option = state.state

    async def async_select_option(self, option: str) -> None:
        """Update the selector without sending a vehicle command."""
        self._attr_current_option = option
        self.async_write_ha_state()
