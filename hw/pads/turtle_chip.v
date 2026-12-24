// The finished article: Turtle inside a ring of forty bond pads.
//
//   north  screen (8)              + core power and ground
//   east   screen (2), sound (2), two status lights + core and pad power and ground
//   south  cartridge (4), clock, reset              + core and analog power and ground
//   west   buttons (8)                              + pad power and ground
//
// A signal pad is a general-purpose driver from the sky130 kit, permanently told to be an input (DM = 001)
// or an output (DM = 110) by a little "tie" cell that supplies constant ones and zeros. The arrangement
// follows the pad ring of github.com/lai3d/suanpan (Apache-2.0).

`define PAD_COMMON(name, padnet) \
    wire name``_one, name``_zero, name``_hi, name``_lo; \
    (* keep *) sky130_fd_sc_hd__conb_1 name``_tie (.HI(name``_one), .LO(name``_zero)); \
    (* keep *) sky130_ef_io__gpiov2_pad_wrapped name (.PAD(padnet), \
        .TIE_HI_ESD(name``_hi), .TIE_LO_ESD(name``_lo), \
        .ENABLE_H(name``_hi), .HLD_H_N(name``_hi), .ENABLE_INP_H(name``_lo), \
        .ENABLE_VDDA_H(name``_lo), .ENABLE_VSWITCH_H(name``_lo), .ENABLE_VDDIO(name``_one), \
        .IB_MODE_SEL(name``_zero), .VTRIP_SEL(name``_zero), .SLOW(name``_zero), .HLD_OVR(name``_zero), \
        .ANALOG_EN(name``_zero), .ANALOG_SEL(name``_zero), .ANALOG_POL(name``_zero),
`define PAD_IN(name, padnet, corenet) `PAD_COMMON(name, padnet) \
        .DM({name``_zero, name``_zero, name``_one}), .OE_N(name``_one), .OUT(name``_zero), \
        .INP_DIS(name``_zero), .IN(corenet));
`define PAD_OUT(name, padnet, corenet) `PAD_COMMON(name, padnet) \
        .DM({name``_one, name``_one, name``_zero}), .OE_N(name``_zero), .OUT(corenet), \
        .INP_DIS(name``_one));

module turtle_chip (
    inout wire clk_pad, rst_n_pad,
    inout wire key0_pad, key1_pad, key2_pad, key3_pad, key4_pad, key5_pad, key6_pad, key7_pad,
    inout wire lcd_op0_pad, lcd_op1_pad,
    inout wire lcd_d0_pad, lcd_d1_pad, lcd_d2_pad, lcd_d3_pad, lcd_d4_pad, lcd_d5_pad, lcd_d6_pad, lcd_d7_pad,
    inout wire audio0_pad, audio1_pad, cart_cs_n_pad, cart_sck_pad, cart_mosi_pad, cart_miso_pad,
    inout wire halted_pad, heart_pad,
    inout wire vccd_n_pad, vccd_e_pad, vccd_s_pad, vssd_n_pad, vssd_e_pad, vssd_s_pad,
    inout wire vddio_e_pad, vssio_e_pad, vddio_w_pad, vssio_w_pad, vdda_s_pad, vssa_s_pad
);
  wire       clk, rst_n, cart_cs_n, cart_sck, cart_mosi, cart_miso, halted, heart;
  wire [7:0] key, lcd_d;
  wire [1:0] lcd_op, audio;

  turtle u (
      .clk(clk), .rst_n(rst_n), .key(key), .lcd_op(lcd_op), .lcd_d(lcd_d), .audio(audio), .cart_cs_n(cart_cs_n),
      .cart_sck(cart_sck), .cart_mosi(cart_mosi), .cart_miso(cart_miso), .halted(halted), .heart(heart));

  `PAD_IN (io_clk, clk_pad, clk)
  `PAD_IN (io_rst_n, rst_n_pad, rst_n)
  `PAD_IN (io_key0, key0_pad, key[0])
  `PAD_IN (io_key1, key1_pad, key[1])
  `PAD_IN (io_key2, key2_pad, key[2])
  `PAD_IN (io_key3, key3_pad, key[3])
  `PAD_IN (io_key4, key4_pad, key[4])
  `PAD_IN (io_key5, key5_pad, key[5])
  `PAD_IN (io_key6, key6_pad, key[6])
  `PAD_IN (io_key7, key7_pad, key[7])
  `PAD_IN (io_cart_miso, cart_miso_pad, cart_miso)
  `PAD_OUT(io_cart_cs_n, cart_cs_n_pad, cart_cs_n)
  `PAD_OUT(io_cart_sck, cart_sck_pad, cart_sck)
  `PAD_OUT(io_cart_mosi, cart_mosi_pad, cart_mosi)
  `PAD_OUT(io_lcd_op0, lcd_op0_pad, lcd_op[0])
  `PAD_OUT(io_lcd_op1, lcd_op1_pad, lcd_op[1])
  `PAD_OUT(io_lcd_d0, lcd_d0_pad, lcd_d[0])
  `PAD_OUT(io_lcd_d1, lcd_d1_pad, lcd_d[1])
  `PAD_OUT(io_lcd_d2, lcd_d2_pad, lcd_d[2])
  `PAD_OUT(io_lcd_d3, lcd_d3_pad, lcd_d[3])
  `PAD_OUT(io_lcd_d4, lcd_d4_pad, lcd_d[4])
  `PAD_OUT(io_lcd_d5, lcd_d5_pad, lcd_d[5])
  `PAD_OUT(io_lcd_d6, lcd_d6_pad, lcd_d[6])
  `PAD_OUT(io_lcd_d7, lcd_d7_pad, lcd_d[7])
  `PAD_OUT(io_audio0, audio0_pad, audio[0])
  `PAD_OUT(io_audio1, audio1_pad, audio[1])
  `PAD_OUT(io_halted, halted_pad, halted)
  `PAD_OUT(io_heart, heart_pad, heart)

  (* keep *) sky130_ef_io__vccd_lvc_clamped_pad  pwr_vccd_n  (.VCCD_PAD(vccd_n_pad));
  (* keep *) sky130_ef_io__vccd_lvc_clamped_pad  pwr_vccd_e  (.VCCD_PAD(vccd_e_pad));
  (* keep *) sky130_ef_io__vccd_lvc_clamped_pad  pwr_vccd_s  (.VCCD_PAD(vccd_s_pad));
  (* keep *) sky130_ef_io__vssd_lvc_clamped_pad  pwr_vssd_n  (.VSSD_PAD(vssd_n_pad));
  (* keep *) sky130_ef_io__vssd_lvc_clamped_pad  pwr_vssd_e  (.VSSD_PAD(vssd_e_pad));
  (* keep *) sky130_ef_io__vssd_lvc_clamped_pad  pwr_vssd_s  (.VSSD_PAD(vssd_s_pad));
  (* keep *) sky130_ef_io__vddio_hvc_clamped_pad pwr_vddio_e (.VDDIO_PAD(vddio_e_pad));
  (* keep *) sky130_ef_io__vddio_hvc_clamped_pad pwr_vddio_w (.VDDIO_PAD(vddio_w_pad));
  (* keep *) sky130_ef_io__vssio_hvc_clamped_pad pwr_vssio_e (.VSSIO_PAD(vssio_e_pad));
  (* keep *) sky130_ef_io__vssio_hvc_clamped_pad pwr_vssio_w (.VSSIO_PAD(vssio_w_pad));
  (* keep *) sky130_ef_io__vdda_hvc_clamped_pad  pwr_vdda_s  (.VDDA_PAD(vdda_s_pad));
  (* keep *) sky130_ef_io__vssa_hvc_clamped_pad  pwr_vssa_s  (.VSSA_PAD(vssa_s_pad));
endmodule
