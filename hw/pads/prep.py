"""Collects the pad cells this chip uses from the sky130 kit into hw/pads/gen (run inside the LibreLane image).

What it fixes, and why, was worked out by github.com/lai3d/suanpan (Apache-2.0), asic/pads_prep.sh:
the kit spreads the pads over four GDS files, and its LEF has obstructions hanging over the neighbouring pad.
"""
import glob, os
import klayout.db as kdb
IO = glob.glob('/hw/pdk/ciel/sky130/versions/*/sky130A')[0] + '/libs.ref/sky130_fd_io'
OUT = '/hw/pads/gen'; os.makedirs(OUT, exist_ok=True)
SUPPLY = {'vccd_lvc': 'VCCD', 'vssd_lvc': 'VSSD', 'vddio_hvc': 'VDDIO', 'vssio_hvc': 'VSSIO', 'vdda_hvc': 'VDDA', 'vssa_hvc': 'VSSA'}
CELLS = ['gpiov2_pad_wrapped'] + [f'{k}_clamped_pad' for k in SUPPLY] + ['corner_pad'] + [f'com_bus_slice_{n}um' for n in (20, 10, 5, 1)] + \
        ['connect_vcchib_vccd_and_vswitch_vddio_slice_20um']

with open(OUT + '/pads_bb.v', 'w') as f:
    for k, v in SUPPLY.items(): f.write(f'(* blackbox *) module sky130_ef_io__{k}_clamped_pad (inout {v}_PAD); endmodule\n')
    ins = 'OUT OE_N INP_DIS IB_MODE_SEL VTRIP_SEL SLOW HLD_OVR HLD_H_N ENABLE_H ENABLE_INP_H ENABLE_VDDA_H ENABLE_VSWITCH_H ENABLE_VDDIO ANALOG_EN ANALOG_SEL ANALOG_POL'
    f.write('(* blackbox *) module sky130_ef_io__gpiov2_pad_wrapped (inout PAD, output IN, output IN_H, output TIE_HI_ESD, output TIE_LO_ESD, input [2:0] DM, '
            + ', '.join('input ' + p for p in ins.split()) + ', inout PAD_A_NOESD_H, inout PAD_A_ESD_0_H, inout PAD_A_ESD_1_H); endmodule\n')

w, obs, layer = 0.0, False, ''
with open(OUT + '/sky130_ef_io.lef', 'w') as f:
    for line in open(IO + '/lef/sky130_ef_io.lef'):
        t = line.split()
        if t[:1] == ['MACRO']: w, obs = 0.0, False
        if t[:1] == ['SIZE']: w = float(t[1])
        if t[:1] == ['OBS']: obs = True
        if t[:1] == ['LAYER']: layer = t[1]
        if obs and t[:1] == ['RECT'] and layer in ('met3', 'met4') and float(t[1]) >= w: continue
        f.write(line)

ly = kdb.Layout()
for g in ('sky130_fd_io', 'sky130_ef_io', 'sky130_ef_io__gpiov2_pad_wrapped', 'sky130_ef_io__connect_vcchib_vccd_and_vswitch_vddio_slice_20um'):
    ly.read(f'{IO}/gds/{g}.gds')
keep = set()
for c in CELLS:
    cell = ly.cell('sky130_ef_io__' + c); keep.add(cell.cell_index()); keep.update(cell.called_cells())
ly.delete_cells([c.cell_index() for c in ly.each_cell() if c.cell_index() not in keep])
ly.write(OUT + '/pads.gds')
print(len(CELLS), 'pad cells,', ly.cells(), 'cells below them')
