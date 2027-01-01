//! Everything solid that a wheel can roll on.

/// State of the ground everywhere. It picks one of the three grips of a [`Surface`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Weather {
    #[default]
    Dry = 0,
    Wet = 1,
    Snow = 2,
}

/// One line of `packages/content/surfaces.json`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Surface {
    /// Of bodies that slide over it, for example boxes.
    pub friction: f32,
    /// Of tyres when it is dry, wet, and under snow. 1 is dry asphalt.
    pub grip: [f32; 3],
    /// Force that slows a rolling wheel down, as a share of the weight on it.
    pub rolling: f32,
}

impl Surface {
    /// The endless floor of a world without a map.
    pub const ROAD: Self = Self {
        friction: 0.5,
        grip: [1.0, 0.7, 0.3],
        rolling: 0.012,
    };
}
