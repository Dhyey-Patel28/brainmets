"""Grid placement and probability fusion on native-resolution arrays."""

import numpy as np


def tile_starts(length, crop, stride):
    """Cover an axis in stride order, placing the final tile against the boundary."""
    if length <= crop:
        return [0]
    last = length - crop
    starts = list(range(0, last + 1, stride))
    if starts[-1] != last:
        starts.append(last)
    return starts


def nb29_base_probability(main_240, main_288, global_two, global_three, zoom_17, slab_27):
    """Fuse aligned probabilities before Notebook 29's threshold and component filter.

    Each main input has two channels: whole-tumor probability and the previously
    computed auxiliary union. All other inputs are scalar maps on the same grid.
    Keep the float32 conversions at the intermediate blends used in the notebook.
    """

    def blend(first, second, weight):
        return ((1 - weight) * first + weight * second).astype(np.float32)

    main = blend(blend(main_240[0], main_240[1], 0.25), blend(main_288[0], main_288[1], 0.25), 0.50)
    global_mean = blend(global_two, global_three, 0.50)
    global_and_zoom = blend(global_mean, zoom_17, 0.50)
    return blend(blend(main, global_and_zoom, 0.50), slab_27, 0.15)
