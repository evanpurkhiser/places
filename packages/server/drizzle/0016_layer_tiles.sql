CREATE TABLE "layer_tiles" (
	"layer" text NOT NULL,
	"z" smallint NOT NULL,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "layer_tiles_layer_z_x_y_pk" PRIMARY KEY("layer","z","x","y")
);
